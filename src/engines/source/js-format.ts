import { ToolError, type Engine } from '../../registry.ts';
import { lexJs, type JsToken } from './js-lexer.ts';
import { MAX_JSON_DEPTH } from '../json-deep.ts';

// A JavaScript and TypeScript formatter that only changes whitespace. It
// keeps every line break the author wrote (blank-line runs shrink to one),
// adds breaks only after ; { } and the commas of a multi-line object, before },
// and around the case labels of a switch (places where a new line can never
// change the meaning), indents by nesting, and spaces operators. The
// output is lexed again and must give the very same tokens, or the tool fails.

const CLOSE: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'typeof', 'await', 'yield', 'case', 'in', 'of', 'instanceof', 'new', 'delete', 'void', 'throw', 'else', 'do', 'export', 'import', 'from', 'as', 'satisfies', 'extends', 'implements', 'keyof', 'is']);
const VALUE_WORDS = new Set(['this', 'super', 'null', 'true', 'false', 'undefined']);
const NO_SPACE_AFTER = new Set(['(', '[', '.', '?.', '...', '!', '~', '@', '#']);
const NO_SPACE_BEFORE = new Set([')', ']', ',', ';', '.', '?.']);
/** Tokens that may follow } on the same line. */
const AFTER_CLOSE_SAME_LINE = new Set([')', ']', ',', ';', '.', '?.', 'else', 'catch', 'finally', 'while', ':', '?', '=', '=>', '||', '&&', '??', '+', '-', '*', '/', 'as', 'satisfies', '!', '|', '&', '[', '(', '>', '<']);

/** Keywords after which { starts an object literal, a pattern or an import list, not a block. */
const EXPRESSION_BEFORE = new Set(['return', 'case', 'typeof', 'in', 'of', 'new', 'delete', 'throw', 'yield', 'await', 'export', 'import', 'from', 'as', 'satisfies', 'default', 'const', 'let', 'var', 'instanceof', 'type']);
const isComment = (t: JsToken | undefined) => t?.type === 'line-comment' || t?.type === 'block-comment';
const endsOperand = (t: JsToken | undefined) => !!t && (t.type === 'name' || t.type === 'number' || t.type === 'string' || t.type === 'template' || t.type === 'regex' || (t.type === 'keyword' && VALUE_WORDS.has(t.text)) || (t.type === 'punct' && (t.text === ')' || t.text === ']' || t.text === '}')));

/**
 * In TypeScript, mark < and > that bracket type arguments, so they are not spaced as comparisons.
 * A list closed by >= (type C<T>=..., Map<K, Set<V>>=...) is closed by its > part: TypeScript reads
 * the > and the = apart there, so those tokens are listed in `splits` for formatJs to separate.
 */
function markGenerics(tokens: JsToken[], splits: Set<number> = new Set()): Set<number> {
  const marked = new Set<number>();
  const ALLOWED = new Set([',', '.', '|', '&', '[', ']', '(', ')', '{', '}', ':', ';', '?', '=>', '=', '<', '>', '>>', '>>>', '...', '-', '?.']);
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1]!;
    if (t.text !== '<' || t.type !== 'punct' || t.space) continue;
    if (!(prev.type === 'name' || (prev.type === 'keyword' && !CONTROL.has(prev.text)) || prev.text === '.')) continue;
    let depth = 1;
    const brackets: string[] = [];
    const inside: number[] = [i];
    let split = -1;
    let j = i + 1;
    for (; j < tokens.length && depth > 0; j++) {
      const u = tokens[j]!;
      if (u.type === 'punct') {
        if ((u.text === '>=' || u.text === '>>=' || u.text === '>>>=') && !brackets.length && depth === u.text.length - 1) {
          split = j;
          inside.push(j);
          depth = 0;
          j++;
          break;
        }
        if (!ALLOWED.has(u.text)) break;
        if (u.text === '<') depth++;
        else if (u.text === '>' || u.text === '>>' || u.text === '>>>') {
          if (brackets.length) break;
          depth -= u.text.length;
          if (depth < 0) break;
        } else if (u.text in CLOSE) brackets.push(CLOSE[u.text]!);
        else if (u.text === ')' || u.text === ']' || u.text === '}') { if (brackets.pop() !== u.text) break; }
        else if (u.text === ';' && !brackets.includes('}')) break;
        if (u.text === '<' || u.text.startsWith('>')) inside.push(j);
      } else if (u.type === 'line-comment' || u.type === 'block-comment' || u.type === 'regex' || u.type === 'template') break;
    }
    if (depth !== 0) continue;
    // As TypeScript decides: type arguments are never followed on the same line by an operand
    // (a<b ? -1 : a>b ? 1 : 0, or x<y, z = p>q, are comparisons). A type list may be followed by
    // ( . , ; = | & { [ ) ] } > and keywords such as extends; a line break also ends it.
    const next = tokens[j];
    if (split < 0 && next && !next.newline && startsOperand(next)) continue;
    if (split >= 0) splits.add(split);
    for (const k of inside) marked.add(k);
  }
  return marked;
}

/** A token that starts an operand, so cannot follow a type argument list on its line. */
function startsOperand(t: JsToken): boolean {
  if (t.type === 'name' || t.type === 'number' || t.type === 'string' || t.type === 'regex') return true;
  if (t.type === 'keyword') return VALUE_WORDS.has(t.text) || ['typeof', 'new', 'void', 'delete', 'await', 'function'].includes(t.text);
  return t.type === 'punct' && ['!', '~', '++', '--', '+', '-', '<'].includes(t.text);
}

export function formatJs(source: string, { indent, typescript, check = true }: { indent: string; typescript: boolean; check?: boolean }): string {
  let tokens = lexJs(source.replace(/\r\n?/g, '\n'));
  if (tokens.length === 0) return '';
  if (typescript) {
    // Split the >= that closes a type argument list into > and =, as TypeScript reads it.
    const splits = new Set<number>();
    markGenerics(tokens, splits);
    if (splits.size) {
      tokens = tokens.flatMap((t, k) => (splits.has(k) ? [{ ...t, text: t.text.slice(0, -1) }, { type: 'punct' as const, text: '=', newline: false, blank: false, space: false }] : [t]));
    }
  }
  const generic = typescript ? markGenerics(tokens) : new Set<number>();
  // Matching brackets, and whether the author broke the line inside each { }.
  const partner = new Map<number, number>();
  const opens: number[] = [];
  tokens.forEach((t, i) => {
    if (t.type !== 'punct' || generic.has(i)) return;
    if (t.text in CLOSE) {
      opens.push(i);
      // Each level is indented on its own lines, so the output grows with the square of the depth.
      if (opens.length > MAX_JSON_DEPTH) throw new ToolError(`The code nests brackets more than ${MAX_JSON_DEPTH} levels deep, too deep to lay out`);
    }
    else if (t.text === ')' || t.text === ']' || t.text === '}') {
      const o = opens.pop();
      if (o === undefined || CLOSE[tokens[o]!.text] !== t.text) throw new ToolError(`"${t.text}" does not match an opening bracket; the code is not valid JavaScript`);
      partner.set(o, i);
      partner.set(i, o);
    }
  });
  if (opens.length) throw new ToolError(`"${tokens[opens.at(-1)!]!.text}" is never closed`);
  // A { that opens a block is always broken over lines; one that opens an object
  // literal, a pattern or an import list keeps the author's choice.
  const brokenBrace = new Set<number>();
  // Braces that open an object literal, pattern or import list, and braces that open the body of a switch.
  const literalBrace = new Set<number>();
  const switchBrace = new Set<number>();
  const braces = [...partner].filter(([o, c]) => o < c && tokens[o]!.text === '{').sort((a, b) => (a[1] - a[0]) - (b[1] - b[0]));
  // Inner braces first, so an object holding a multi-line block is itself broken.
  for (const [o, c] of braces) {
    if (c === o + 1) continue;
    const before = tokens[o - 1];
    const block = !before || (before.type === 'punct' && [')', '=>', ';', '{', '}', '>'].includes(before.text))
      || (before.type === 'keyword' && !EXPRESSION_BEFORE.has(before.text))
      || before.type === 'name' || isComment(before) || generic.has(o - 1);
    let inner = false;
    for (let k = o + 1; k <= c && !inner; k++) {
      const u = tokens[k]!;
      inner = u.newline || brokenBrace.has(k);
      // A statement inside means a block, such as case x: { ... }.
      if (u.text === ';' && u.type === 'punct') inner = true;
      if (u.type === 'punct' && u.text in CLOSE && partner.has(k)) k = partner.get(k)!;
      if (brokenBrace.has(partner.get(k) ?? -1)) inner = true;
    }
    if (block || inner) brokenBrace.add(o);
    if (!block) literalBrace.add(o);
    const head = before?.text === ')' ? partner.get(o - 1) : undefined;
    if (head !== undefined && tokens[head - 1]?.type === 'keyword' && tokens[head - 1]!.text === 'switch') switchBrace.add(o);
  }

  let out = '';
  // The first entry stands for the top level, outside any bracket.
  // In a switch body, `label` is set from case or default to its colon, and `body` while the statements after it are indented.
  const stack: { index: number; broken: boolean; ternary: number; label?: boolean; body?: boolean; afterLabel?: boolean }[] = [{ index: -1, broken: false, ternary: 0 }];
  const level = (): number => stack.filter((s) => s.broken).length + stack.filter((s) => s.body).length;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    const isClose = t.type === 'punct' && (t.text === ')' || t.text === ']' || t.text === '}') && partner.has(i);
    let opener: (typeof stack)[number] | undefined;
    if (isClose) {
      opener = stack.pop();
    }
    // Decide on a line break before this token.
    let newline = false;
    const top = stack.at(-1)!;
    const inSwitch = switchBrace.has(top.index);
    let caseLabel = false;
    // Each case label starts a line at the level of the switch body; the statements after it go on their own lines, one level in.
    if (inSwitch && t.type === 'keyword' && (t.text === 'case' || t.text === 'default') && !top.label) {
      top.label = true;
      top.body = false;
      caseLabel = true;
      if (prev && (isComment(prev) || (prev.type === 'punct' && [';', ':', '{', '}'].includes(prev.text)))) newline = true;
    } else if (inSwitch && top.afterLabel) {
      // case x: { ... } keeps its block on the label's line, and the block indents itself.
      if (t.type === 'punct' && t.text === '{') top.body = false;
      else if (!isClose && !(t.type === 'line-comment' && !t.newline)) newline = true;
    }
    if (inSwitch) top.afterLabel = false;
    // A multi-line object literal: one property a line.
    if (prev && prev.type === 'punct' && prev.text === ',' && !isClose && literalBrace.has(top.index) && brokenBrace.has(top.index)) newline = true;
    if (prev) {
      if (t.newline || prev.type === 'line-comment') newline = true;
      // The ; belongs to the bracket that holds it: when this token closes one (the ) of for (;;)), that one.
      else if (prev.type === 'punct' && prev.text === ';' && ((isClose ? opener! : stack.at(-1)!).index < 0 || brokenBrace.has((isClose ? opener! : stack.at(-1)!).index))) newline = true;
      else if (prev.type === 'punct' && prev.text === '{' && brokenBrace.has(i - 1) && !(t.text === '}' && partner.get(i) === i - 1)) newline = true;
      else if (isClose && t.text === '}' && opener?.broken) newline = true;
      else if (prev.type === 'punct' && prev.text === '}' && brokenBrace.has(partner.get(i - 1)!) && !AFTER_CLOSE_SAME_LINE.has(t.text)) newline = true;
    }
    if (newline) {
      const top = stack.at(-1);
      if (top && top.index === i - 1) top.broken = true;
      // An operand, then a line break, then something that cannot continue the expression: automatic
      // semicolon insertion ends the statement there (let x = 5 / let y = x), so the next line is not a continuation.
      const asiBreak = endsOperand(prev) && startsStatement(t);
      const continued = !!prev && !isClose && !asiBreak && !caseLabel && !(prev.type === 'punct' && [';', '{', '}', ',', '(', '[', ':'].includes(prev.text)) && !isComment(prev) && !isComment(t) && t.text !== '}';
      const depth = level() + (continued ? 1 : 0);
      let end = out.length;
      while (end > 0 && (out[end - 1] === ' ' || out[end - 1] === '\t')) end--;
      if (end < out.length) out = out.slice(0, end);
      out += (t.blank && out ? '\n\n' : '\n') + indent.repeat(depth);
    } else if (prev) {
      out += spaceBetween(tokens, i, generic, stack) ? ' ' : '';
    }
    out += t.text;
    const holder = stack.at(-1)!;
    if (t.type === 'punct' && t.text === ':' && switchBrace.has(holder.index) && holder.label && holder.ternary === 0) {
      holder.label = false;
      holder.body = true;
      holder.afterLabel = true;
    }
    if (t.type === 'punct') {
      if (t.text in CLOSE && partner.has(i)) {
        stack.push({ index: i, broken: false, ternary: 0 });
      } else if (t.text === '?' && !isOptionalMarker(tokens, i)) {
        stack.at(-1)!.ternary++;
      } else if (t.text === ':' && stack.at(-1)!.ternary > 0) stack.at(-1)!.ternary--;
    }
  }
  const result = out.replace(/^\n+/, '').replace(/[ \t]+$/gm, '') + '\n';
  // Prove nothing but whitespace changed.
  const before = tokens.map((x) => `${x.type}\u0000${x.text}`);
  const after = lexJs(result).map((x) => `${x.type}\u0000${x.text}`);
  if (check && (before.length !== after.length || before.some((x, k) => x !== after[k]))) {
    throw new ToolError('Formatting would change how this code reads, so it was stopped; the input may use syntax this formatter does not know (such as JSX)');
  }
  return result;
}

/** Keywords that join two operands, so a line starting with one continues the expression above. */
const BINARY_WORDS = new Set(['in', 'of', 'instanceof', 'as', 'satisfies', 'extends', 'implements', 'is']);

/** Whether this token, at the start of a line after an operand, begins a new statement rather than continuing. */
function startsStatement(t: JsToken): boolean {
  if (t.type === 'name' || t.type === 'number' || t.type === 'string' || t.type === 'regex') return true;
  if (t.type === 'keyword') return !BINARY_WORDS.has(t.text);
  return t.type === 'punct' && (t.text === '++' || t.text === '--' || t.text === '!' || t.text === '~' || t.text === '{' || t.text === '@' || t.text === '#');
}

function isOptionalMarker(tokens: JsToken[], i: number): boolean {
  const next = tokens[i + 1];
  if (!next || next.type !== 'punct') return false;
  // ?: straight after ] (a mapped type's [K in keyof T]?: or its -?: and +?:) is never a conditional, which needs an operand between.
  if (next.text === ':' && (tokens[i - 1]?.text === ']' || isMappedModifier(tokens, i - 1))) return true;
  return [':', ')', ',', '=', ';'].includes(next.text) && tokens[i - 1]?.type === 'name';
}

/** The - or + of a mapped type's -?: or +?: (and -readonly / +readonly are left as they are). */
const isMappedModifier = (tokens: JsToken[], i: number) =>
  (tokens[i]?.text === '-' || tokens[i]?.text === '+') && tokens[i]?.type === 'punct' && tokens[i - 1]?.text === ']' && tokens[i + 1]?.text === '?' && tokens[i + 2]?.text === ':';

const JOINABLE = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**', '//', '/*'];

function spaceBetween(tokens: JsToken[], i: number, generic: Set<number>, stack: { ternary: number }[]): boolean {
  const t = tokens[i]!;
  const prev = tokens[i - 1]!;
  if (layoutSpace(tokens, i, generic, stack)) return true;
  // Never let two tokens run together into a different one (x! === y must not become x!===y).
  const joined = prev.text + t.text;
  if (prev.type === 'punct' && (t.type === 'punct' || t.type === 'regex') && JOINABLE.some((p) => joined.startsWith(p) && p.length > prev.text.length)) return true;
  if (/[\w$]$/.test(prev.text) && /^[\w$]/.test(t.text)) return true;
  // "1 .toString()" must not become "1.toString()".
  if (prev.type === 'number' && /^\d+$/.test(prev.text) && t.text.startsWith('.')) return true;
  return false;
}

function layoutSpace(tokens: JsToken[], i: number, generic: Set<number>, stack: { ternary: number }[]): boolean {
  const t = tokens[i]!;
  const prev = tokens[i - 1]!;
  const before = tokens[i - 2];
  if (isComment(t) || isComment(prev)) return true;
  if (generic.has(i)) return false;
  if (isMappedModifier(tokens, i) || isMappedModifier(tokens, i - 1)) return false;
  if (generic.has(i - 1)) return prev.text === '<' ? false : !(t.text === '(' || t.text === '[' || NO_SPACE_BEFORE.has(t.text) || t.text === '>' || generic.has(i));
  if (prev.type === 'punct') {
    if (NO_SPACE_AFTER.has(prev.text)) return false;
    // Prefix operators stick to their operand.
    if ((prev.text === '++' || prev.text === '--') && !endsOperand(before)) return false;
    if ((prev.text === '+' || prev.text === '-') && !endsOperand(before)) return false;
    if (prev.text === '{' && t.text === '}') return false;
  }
  if (prev.type === 'keyword' && (prev.text === 'typeof' || prev.text === 'void' || prev.text === 'delete' || prev.text === 'new' || prev.text === 'await')) return true;
  if (t.type === 'punct') {
    if (NO_SPACE_BEFORE.has(t.text)) return false;
    if ((t.text === '++' || t.text === '--') && endsOperand(prev)) return false;
    if (t.text === '!' && endsOperand(prev)) return false; // TypeScript non-null assertion
    if (t.text === '(') return !(prev.type === 'name' || prev.type === 'template' || (prev.type === 'punct' && (prev.text === ')' || prev.text === ']' || prev.text === '>')) || (prev.type === 'keyword' && ['super', 'import', 'this', 'get', 'set', 'async', 'static', 'of', 'from', 'type', 'as', 'is', 'keyof', 'declare', 'readonly', 'namespace', 'module'].includes(prev.text) && !CONTROL.has(prev.text)));
    if (t.text === '[') return !endsOperand(prev) || prev.text === '}';
    if (t.text === ':') return stack.at(-1)!.ternary > 0;
    if (t.text === '?' && isOptionalMarker(tokens, i)) return false;
  }
  if (prev.type === 'punct' && prev.text === '?' && isOptionalMarker(tokens, i - 1)) return t.text !== ':' && t.text !== ')' && t.text !== ',';
  return true;
}

export const jsFormat: Engine = {
  id: 'js-format',
  params: {
    input: { type: 'text', description: 'The JavaScript or TypeScript source.', required: true },
    indent: { type: 'enum', values: ['2', '4', 'tab'], default: '2', description: 'Indent with 2 or 4 spaces, or tabs.' },
    language: { type: 'enum', values: ['javascript', 'typescript'], default: 'javascript', description: 'typescript also keeps type arguments such as Array<string> tight.' },
  },
  run({ input, indent, language }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    let text: string;
    try {
      text = formatJs(input, { indent: indent === 'tab' ? '\t' : ' '.repeat(Number(indent)), typescript: language === 'typescript' });
    } catch (error) {
      // The / of a JSX end tag (</div>) reads as an unclosed regular expression; name the real cause.
      if (error instanceof ToolError && /regular expression is never closed|would change how this code reads/.test(error.message) && /<([A-Za-z][\w.-]*)(\s[^<>]*)?\/?>[\s\S]*?(<\/\1\s*>|\/>)|<\/?>/.test(input)) {
        throw new ToolError('JSX and TSX are not supported by this formatter: the code holds <Tag>...</Tag> markup, which is not JavaScript or TypeScript syntax');
      }
      throw error;
    }
    return { text: text.replace(/\n$/, ''), data: { lines: text.split('\n').length - 1 } };
  },
};
