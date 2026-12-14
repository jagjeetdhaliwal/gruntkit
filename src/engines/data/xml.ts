import { ToolError, type Engine } from '../../registry.ts';

// A well-formedness checker and re-indenter for XML 1.0 documents.
//
// Checked: one root element, matching and properly nested tags, attribute
// syntax and uniqueness, comments, CDATA, processing instructions, the XML
// declaration, character and entity references, and legal characters.
//
// Not checked: namespace prefix bindings and DTD validity. A DOCTYPE with an
// internal subset ([ ... ]) is rejected as unsupported, because entities
// declared there change what is well-formed.

const START = ':A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const NAME = new RegExp(`[${START}][${START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*`, 'uy');
const NAME_START_CHAR = new RegExp(`[${START}]`, 'u');
const NAME_CHAR = new RegExp(`[${START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]`, 'u');
const BAD_CHAR = /[^\u0009\u000A\u000D -\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
const SPACE = ' \t\n\r';
const EXTERNAL_ID = /SYSTEM[ \t\r\n]+(?:"[^"]*"|'[^']*')|PUBLIC[ \t\r\n]+(?:"[-'()+,.\/:=?;!*#@$_% \r\na-zA-Z0-9]*"|'[-()+,.\/:=?;!*#@$_% \r\na-zA-Z0-9]*')[ \t\r\n]+(?:"[^"]*"|'[^']*')/y;
const PREDEFINED = ['lt', 'gt', 'amp', 'apos', 'quot'];
/** Deepest nesting of elements accepted. */
export const MAX_XML_DEPTH = 1000;

export interface Attribute { name: string; quote: string; value: string }
export interface Element { type: 'element'; name: string; attributes: Attribute[]; selfClosing: boolean; children: Node[] }
/** Anything that is copied through unchanged: text, CDATA, comments, PIs, the declaration, the DOCTYPE. */
export interface Raw { type: 'text' | 'cdata' | 'comment' | 'pi' | 'declaration' | 'doctype'; raw: string }
export type Node = Element | Raw;

class XmlError extends Error {
  position: number;
  constructor(message: string, position: number) {
    super(message);
    this.position = position;
  }
}

function locate(input: string, position: number) {
  const before = input.slice(0, position);
  return { line: before.split('\n').length, column: position - before.lastIndexOf('\n') };
}

function validCodePoint(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

function parseXml(input: string): Node[] {
  let pos = 0;
  let hasDoctype = false;
  const fail = (message: string, at = pos): never => {
    throw new XmlError(message, at);
  };

  const bad = BAD_CHAR.exec(input);
  if (bad) fail(`character U+${bad[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')} is not allowed in XML`, bad.index);

  const skipSpace = (): boolean => {
    const start = pos;
    while (pos < input.length && SPACE.includes(input[pos]!)) pos++;
    return pos > start;
  };
  const name = (what: string): string => {
    NAME.lastIndex = pos;
    const match = NAME.exec(input);
    if (!match) return fail(`expected ${what}`);
    pos += match[0].length;
    return match[0];
  };
  /** Check every & in text[from, to) starts a legal reference. */
  const checkReferences = (from: number, to: number): void => {
    for (let i = input.indexOf('&', from); i >= 0 && i < to; i = input.indexOf('&', i + 1)) {
      const match = /^&(?:#([0-9]+)|#x([0-9A-Fa-f]+)|([^;&<\s]+));/.exec(input.slice(i, i + 80));
      if (!match) fail('"&" must start a reference such as &amp; or &#38;; write a literal ampersand as &amp;', i);
      const [, decimal, hex, entity] = match!;
      if (entity !== undefined) {
        NAME.lastIndex = 0;
        const named = NAME.exec(entity);
        if (!named || named[0] !== entity) fail(`"&${entity};" is not a legal entity reference`, i);
        if (!PREDEFINED.includes(entity) && !hasDoctype) fail(`entity "&${entity};" is not defined; only &lt; &gt; &amp; &apos; &quot; exist without a DTD`, i);
      } else {
        const code = decimal !== undefined ? Number(decimal) : parseInt(hex!, 16);
        if (!validCodePoint(code)) fail(`character reference ${match![0]} does not name a legal XML character`, i);
      }
    }
  };
  /** Consume up to and including `terminator`, returning the full raw span from `start`. */
  const until = (terminator: string, start: number, what: string): string => {
    const end = input.indexOf(terminator, pos);
    if (end < 0) fail(`${what} is never closed with ${terminator}`, start);
    pos = end + terminator.length;
    return input.slice(start, pos);
  };

  const comment = (): Raw => {
    const start = pos;
    pos += 4;
    const raw = until('-->', start, 'a comment');
    const body = raw.slice(4, -3);
    if (body.includes('--') || body.endsWith('-')) fail('"--" is not allowed inside a comment', start);
    return { type: 'comment', raw };
  };
  const instruction = (): Raw => {
    const start = pos;
    pos += 2;
    const target = name('a processing instruction target after <?');
    if (target.toLowerCase() === 'xml') fail('an XML declaration is only allowed at the very start of the document', start);
    if (!input.startsWith('?>', pos) && !skipSpace()) fail('expected whitespace or ?> after the processing instruction target');
    return { type: 'pi', raw: until('?>', start, 'a processing instruction') };
  };

  let depth = 0;
  const element = (): Element => {
    const start = pos;
    // Each level is a nested call here and in every tool that walks the tree: refuse before the stack runs out.
    if (++depth > MAX_XML_DEPTH) throw new ToolError(`The elements are nested more than ${MAX_XML_DEPTH.toLocaleString('en-US')} levels deep; this tool handles at most ${MAX_XML_DEPTH.toLocaleString('en-US')}`);
    pos++;
    // Inside an element, a < that cannot start a tag is most often a bare < in the text.
    if (depth > 1 && !NAME_START_CHAR.test(String.fromCodePoint(input.codePointAt(pos) ?? 0x20))) fail('expected an element name after <; a "<" in text must be written as &lt;', pos - 1);
    const tag = name('an element name after <');
    const attributes: Attribute[] = [];
    let selfClosing = false;
    for (;;) {
      const spaced = skipSpace();
      if (pos >= input.length) fail(`the tag <${tag}> is never closed with >`, start);
      if (input[pos] === '>') { pos++; break; }
      if (input.startsWith('/>', pos)) { pos += 2; selfClosing = true; break; }
      if (!spaced) fail(`expected whitespace, > or /> in the tag <${tag}>`);
      const at = pos;
      const attribute = name('an attribute name');
      skipSpace();
      if (input[pos] !== '=') fail(`attribute "${attribute}" needs a value: ${attribute}="..."`);
      pos++;
      skipSpace();
      const quote = input[pos];
      if (quote !== '"' && quote !== "'") fail(`the value of attribute "${attribute}" must be in quotes`);
      const open = pos++;
      const close = input.indexOf(quote!, pos);
      if (close < 0) fail(`the value of attribute "${attribute}" is never closed`, open);
      const less = input.indexOf('<', pos);
      if (less >= 0 && less < close) fail(`"<" is not allowed in an attribute value; write &lt;`, less);
      checkReferences(pos, close);
      if (attributes.some((other) => other.name === attribute)) fail(`attribute "${attribute}" appears twice in <${tag}>`, at);
      attributes.push({ name: attribute, quote: quote!, value: input.slice(pos, close) });
      pos = close + 1;
    }
    const node: Element = { type: 'element', name: tag, attributes, selfClosing, children: [] };
    if (selfClosing) { depth--; return node; }

    for (;;) {
      const next = input.indexOf('<', pos);
      if (next < 0) fail(`<${tag}> is never closed; add </${tag}>`, start);
      if (next > pos) {
        const stray = input.indexOf(']]>', pos);
        if (stray >= 0 && stray < next) fail('"]]>" is not allowed in text; write ]]&gt;', stray);
        checkReferences(pos, next);
        node.children.push({ type: 'text', raw: input.slice(pos, next) });
        pos = next;
      }
      if (input.startsWith('</', pos)) {
        const at = pos;
        pos += 2;
        const closing = name('an element name after </');
        skipSpace();
        if (input[pos] !== '>') fail(`expected > to finish </${closing}`);
        pos++;
        if (closing !== tag) fail(`</${closing}> does not match the open <${tag}>`, at);
        depth--;
        return node;
      }
      if (input.startsWith('<!--', pos)) node.children.push(comment());
      else if (input.startsWith('<![CDATA[', pos)) node.children.push({ type: 'cdata', raw: until(']]>', pos, 'a CDATA section') });
      else if (input.startsWith('<?', pos)) node.children.push(instruction());
      else if (input.startsWith('<!', pos)) fail('unexpected markup declaration inside an element');
      else node.children.push(element());
    }
  };

  const nodes: Node[] = [];
  let root = false;
  if (input.startsWith('<?xml') && SPACE.includes(input[5] ?? '')) {
    const raw = until('?>', 0, 'the XML declaration');
    if (!/^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.[0-9]+\1([ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])[A-Za-z][A-Za-z0-9._-]*\3)?([ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(yes|no)\5)?[ \t\r\n]*\?>$/.test(raw)) {
      fail('the XML declaration is malformed; expected <?xml version="1.0" encoding="..." standalone="yes|no"?>', 0);
    }
    nodes.push({ type: 'declaration', raw });
  }
  for (;;) {
    skipSpace();
    if (pos >= input.length) break;
    if (input[pos] !== '<') fail(root ? 'text is not allowed after the root element' : 'text is not allowed before the root element');
    if (input.startsWith('<!--', pos)) nodes.push(comment());
    else if (input.startsWith('<?', pos)) nodes.push(instruction());
    else if (input.startsWith('<!DOCTYPE', pos)) {
      if (root || hasDoctype) fail(hasDoctype ? 'only one DOCTYPE is allowed' : 'the DOCTYPE must come before the root element');
      const start = pos;
      pos += 9;
      if (!skipSpace()) fail('expected whitespace and a name after <!DOCTYPE');
      name('the root element name in the DOCTYPE');
      const spaced = skipSpace();
      EXTERNAL_ID.lastIndex = pos;
      const external = EXTERNAL_ID.exec(input);
      if (external) {
        if (!spaced) fail('expected whitespace before SYSTEM or PUBLIC');
        pos += external[0].length;
        skipSpace();
      }
      if (input[pos] === '[') {
        throw new ToolError('This document has a DOCTYPE with an internal subset ([ ... ]), which this tool does not support; remove the subset or use a full XML parser');
      }
      if (input[pos] !== '>') fail('the DOCTYPE is malformed; expected <!DOCTYPE name>, optionally with SYSTEM "uri" or PUBLIC "id" "uri"', start);
      pos++;
      const raw = input.slice(start, pos);
      hasDoctype = true;
      nodes.push({ type: 'doctype', raw });
    } else if (input.startsWith('<![CDATA[', pos)) fail('a CDATA section is only allowed inside an element');
    else if (input.startsWith('</', pos)) fail('a closing tag has no matching opening tag');
    else if (input.startsWith('<!', pos)) fail('unexpected markup declaration');
    else {
      if (root) fail('a document can have only one root element');
      nodes.push(element());
      root = true;
    }
  }
  if (!root) fail('the document has no root element');
  return nodes;
}

/** Parse a whole document, throwing a ToolError with the line and column of the first problem. */
export function readXml(input: string): { nodes: Node[]; root: Element } {
  const source = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  try {
    const nodes = parseXml(source);
    return { nodes, root: nodes.find((node): node is Element => node.type === 'element')! };
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    const where = locate(source, error.position);
    throw new ToolError(`Invalid XML at line ${where.line}, column ${where.column}: ${error.message}`);
  }
}

// ----------------------------------------------------------------- format

const openTag = (node: Element) =>
  `<${node.name}${node.attributes.map((a) => ` ${a.name}=${a.quote}${a.value}${a.quote}`).join('')}${node.selfClosing ? '/' : ''}>`;

/** Serialise with content untouched; only whitespace inside tags is normalised. */
function verbatim(node: Node): string {
  if (node.type !== 'element') return node.raw;
  return node.selfClosing ? openTag(node) : `${openTag(node)}${node.children.map(verbatim).join('')}</${node.name}>`;
}

const isBlankText = (node: Node) => node.type === 'text' && node.raw.trim() === '';

function format(node: Node, depth: number, unit: string, preserve: boolean, lines: string[]): void {
  const pad = unit.repeat(depth);
  if (node.type !== 'element') { lines.push(pad + node.raw); return; }
  const space = node.attributes.find((a) => a.name === 'xml:space')?.value;
  const keep = space === 'preserve' || (preserve && space !== 'default');
  // Whitespace may only be changed where it is the sole text between child elements.
  const structural = !keep && node.children.length > 0 && node.children.every((child) => child.type === 'element' || child.type === 'comment' || child.type === 'pi' || isBlankText(child));
  const hasMarkup = node.children.some((child) => child.type !== 'text');
  if (!structural || !hasMarkup) { lines.push(pad + verbatim(node)); return; }
  lines.push(pad + openTag(node));
  for (const child of node.children) if (child.type !== 'text') format(child, depth + 1, unit, keep, lines);
  lines.push(`${pad}</${node.name}>`);
}

export const xml: Engine = {
  id: 'xml',
  params: {
    input: { type: 'text', description: 'The XML document.', required: true },
    mode: { type: 'enum', values: ['format', 'validate'], description: 'What to do.', default: 'format' },
    indent: { type: 'number', description: 'Spaces per indent level (0-10).', default: 2 },
  },
  run({ input, mode, indent }) {
    // XML itself treats \r\n and \r as \n (XML 1.0 section 2.11).
    const source = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    let nodes: Node[];
    try {
      nodes = parseXml(source);
    } catch (error) {
      if (!(error instanceof XmlError)) throw error;
      const where = locate(source, error.position);
      const message = `line ${where.line}, column ${where.column}: ${error.message}`;
      if (mode === 'validate') return { text: `invalid: ${message}`, data: { valid: false, error: error.message, ...where } };
      throw new ToolError(`Invalid XML at ${message}`);
    }
    if (mode === 'validate') {
      const root = nodes.find((node) => node.type === 'element') as Element;
      return { text: 'valid', data: { valid: true, root: root.name } };
    }
    const unit = ' '.repeat(Math.min(10, Math.max(0, Math.trunc(indent))));
    const lines: string[] = [];
    for (const node of nodes) format(node, 0, unit, false, lines);
    return { text: lines.join('\n') };
  },
};

// The parser, for tools that read the tree (XPath, XSLT).
/** Whether `name` is an XML 1.0 Name (Unicode letters allowed; a colon is allowed too, see isQName). */
export function isXmlName(name: string): boolean {
  NAME.lastIndex = 0;
  return NAME.exec(name)?.[0].length === name.length && name.length > 0;
}

/** A Name with at most one colon, not at either end: a valid name in a document that uses namespaces. */
export const isQName = (name: string) => isXmlName(name) && /^[^:]+(:[^:]+)?$/.test(name);

/** Text made into an XML name: each run of characters a name cannot have becomes "_", and "_" goes first if the start cannot begin one. Colons are replaced too. */
export function toXmlName(text: string): string {
  let joined = '';
  let replaced = false;
  for (const ch of text) {
    const ok = ch !== ':' && NAME_CHAR.test(ch);
    if (ok || !replaced) joined += ok ? ch : '_';
    replaced = !ok;
  }
  return joined && !NAME_START_CHAR.test(Array.from(joined)[0]!) ? `_${joined}` : joined;
}

/** The first character XML 1.0 cannot hold at all (a control character, a lone surrogate, U+FFFE/FFFF), as "U+0001", or undefined. */
export function badXmlChar(text: string): string | undefined {
  const bad = BAD_CHAR.exec(text);
  return bad ? `U+${bad[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` : undefined;
}

export { parseXml, XmlError, locate };
export type { Node as XmlNode, Element as XmlElement };
