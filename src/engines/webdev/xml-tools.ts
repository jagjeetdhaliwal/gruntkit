import { ToolError, type Engine } from '../../registry.ts';
import { evaluate, inScope, isNodeSet, localName, namespaceUri, numberToString, parseDocument, parseXPath, serialize, stringValue, valueKind, type Value, type XNode } from './xpath.ts';

/**
 * Prefixes the expression can use: those in scope on the document element, then any declared
 * further down (the first declaration of a prefix wins). A default namespace (xmlns="...") is not
 * used for unprefixed names, as XPath 1.0 says; bind it to a prefix to select such elements.
 */
function documentPrefixes(doc: XNode): Map<string, string> {
  const root = doc.children.find((n) => n.kind === 'element');
  const map = new Map([...(root ? inScope(root) : [])].filter(([prefix]) => prefix !== ''));
  const visit = (node: XNode) => {
    for (const [prefix, uri] of node.namespaces) if (prefix && !map.has(prefix)) map.set(prefix, uri);
    for (const child of node.children) if (child.kind === 'element') visit(child);
  };
  if (root) visit(root);
  return map;
}
import { transform } from './xslt.ts';

/**
 * A path that selects the node again when pasted back, with positions: /catalog/book[2]/@id.
 * A name in a namespace is written with a prefix bound to it, or as *[local-name()='x'] when
 * none is (as under a default xmlns="..."), with the position counted the same way.
 */
function pathTo(node: XNode, prefixes: Map<string, string>): string {
  if (node.kind === 'root') return '/';
  const prefixFor = (n: XNode, uri: string): string | undefined => {
    const own = n.name.includes(':') ? n.name.slice(0, n.name.indexOf(':')) : '';
    if (own && prefixes.get(own) === uri) return own;
    for (const [prefix, bound] of prefixes) if (bound === uri) return prefix;
    return undefined;
  };
  const parts: string[] = [];
  for (let n: XNode | null = node; n && n.kind !== 'root'; n = n.parent) {
    const uri = namespaceUri(n);
    const local = localName(n.name);
    const prefix = uri ? prefixFor(n, uri) : undefined;
    if (n.kind === 'attribute') {
      parts.unshift(!uri ? `@${local}` : prefix ? `@${prefix}:${local}` : `@*[local-name()='${local}']`);
      continue;
    }
    let test: string;
    let same: (s: XNode) => boolean;
    if (n.kind === 'element') {
      const byLocal = uri !== '' && !prefix;
      test = !uri ? local : prefix ? `${prefix}:${local}` : `*[local-name()='${local}']`;
      same = (s) => s.kind === 'element' && localName(s.name) === local && (byLocal || namespaceUri(s) === uri);
    } else {
      test = n.kind === 'text' ? 'text()' : n.kind === 'comment' ? 'comment()' : 'processing-instruction()';
      same = (s) => s.kind === n!.kind;
    }
    const siblings = n.parent!.children.filter(same);
    parts.unshift(siblings.length > 1 ? `${test}[${siblings.indexOf(n) + 1}]` : test);
  }
  return `/${parts.join('/')}`;
}

/** The first default namespace (xmlns="...") the document declares, if any. */
function defaultNamespace(node: XNode): string | undefined {
  for (const [prefix, uri] of node.namespaces) if (prefix === '' && uri) return uri;
  for (const child of node.children) {
    if (child.kind !== 'element') continue;
    const found = defaultNamespace(child);
    if (found) return found;
  }
  return undefined;
}

export const xpathTest: Engine = {
  id: 'xpath-test',
  params: {
    input: { type: 'text', description: 'The XML document.', required: true },
    xpath: { type: 'string', description: 'An XPath 1.0 expression, such as //book[price > 30]/title or count(//item).', required: true },
    show: { type: 'enum', values: ['xml', 'text', 'paths'], description: 'For matched nodes: their XML, their text value, or a path to each.', default: 'xml' },
    variables: { type: 'text', description: 'Optional variables, one name=value per line, used in the expression as $name (values are strings).', default: '' },
    namespaces: { type: 'text', description: 'Optional prefixes for the expression, one prefix=URI per line, such as x=urn:example; they add to (and override) the prefixes the document declares. Use one for elements under a default xmlns="...".', default: '' },
  },
  run({ input, xpath, show, variables, namespaces }) {
    const doc = parseDocument(input);
    const expr = parseXPath(xpath);
    const vars = new Map<string, Value>();
    for (const line of variables.split(/\r\n|\r|\n/)) {
      if (line.trim() === '') continue;
      const at = line.indexOf('=');
      if (at < 1) throw new ToolError(`Variable line "${line.trim()}" needs the form name=value`);
      vars.set(line.slice(0, at).trim().replace(/^\$/, ''), line.slice(at + 1));
    }
    const prefixes = documentPrefixes(doc);
    for (const line of String(namespaces ?? '').split(/\r\n|\r|\n/)) {
      if (line.trim() === '') continue;
      const match = /^\s*(?:xmlns:)?([A-Za-z_][\w.-]*)\s*=\s*"?([^"]*?)"?\s*$/.exec(line);
      if (!match || !match[2]) throw new ToolError(`Namespace line "${line.trim()}" needs the form prefix=URI, such as x=urn:example`);
      prefixes.set(match[1]!, match[2]);
    }
    const value = evaluate(expr, { node: doc, position: 1, size: 1, variables: vars, namespaces: prefixes });
    if (!isNodeSet(value)) {
      const shown = typeof value === 'number' ? numberToString(value) : String(value);
      return { text: shown, data: { type: valueKind(value), value } };
    }
    const items = value.map((node) => ({ kind: node.kind, path: pathTo(node, prefixes), text: stringValue(node), xml: serialize(node) }));
    const lines = items.map((item) => (show === 'paths' ? item.path : show === 'text' ? item.text : item.xml));
    const header = `${items.length} node${items.length === 1 ? '' : 's'} matched`;
    const data = { type: 'node-set', count: items.length, nodes: items };
    if (items.length) return { text: `${header}\n\n${lines.join('\n')}`, data };
    // Nothing found under a default namespace: most often an unprefixed name that cannot match there.
    const uri = defaultNamespace(doc);
    const name = /(?:^|[/[(|,\s])([A-Za-z_][\w.-]*)(?![\w.:-]|\s*\(|\s*::)/.exec(xpath.replace(/(["'])[^"']*\1/g, ''))?.[1];
    if (!uri || !name || ['and', 'or', 'div', 'mod'].includes(name)) return { text: header, data };
    const bound = [...prefixes].find(([, value]) => value === uri)?.[0];
    const note = `The document's elements are in the namespace ${uri} (its default xmlns), and in XPath 1.0 a name without a prefix matches only elements in no namespace. `
      + (bound ? `Write ${bound}:${name} (${bound} is bound to it), or *[local-name()='${name}'].` : `Add a prefix for it under Namespaces (a=${uri}) and write a:${name}, or use *[local-name()='${name}'].`);
    return { text: `${header}\n\n${note}`, data };
  },
};

export const xsltTransform: Engine = {
  id: 'xslt-transform',
  params: {
    input: { type: 'text', description: 'The XML document to transform.', required: true },
    stylesheet: { type: 'text', description: 'The XSLT 1.0 stylesheet (xsl:stylesheet with templates).', required: true },
  },
  run({ input, stylesheet }) {
    const { text, method, messages } = transform(input, stylesheet);
    // Messages (xsl:message and notes) follow the result, after a blank line and a rule.
    return { text: messages.length ? `${text}\n\n----\n${messages.join('\n')}` : text, data: { method, messages } };
  },
};
