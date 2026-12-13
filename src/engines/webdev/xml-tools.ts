import { ToolError, type Engine } from '../../registry.ts';
import { evaluate, inScope, isNodeSet, numberToString, parseDocument, parseXPath, pathOf, serialize, stringValue, valueKind, type Value, type XNode } from './xpath.ts';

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
    const items = value.map((node) => ({ kind: node.kind, path: pathOf(node), text: stringValue(node), xml: serialize(node) }));
    const lines = items.map((item) => (show === 'paths' ? item.path : show === 'text' ? item.text : item.xml));
    const header = `${items.length} node${items.length === 1 ? '' : 's'} matched`;
    return { text: items.length ? `${header}\n\n${lines.join('\n')}` : header, data: { type: 'node-set', count: items.length, nodes: items } };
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
