import { ToolError } from '../../registry.ts';
import {
  XSLT_NS, escapeAttribute, evaluate, inScope, isNodeSet, localName, makeNode, number, parseDocument, parseXPath, sortNodes, stringValue,
  toBoolean, toNumber, toStringValue, type Context, type Expr, type Value, type XNode,
} from './xpath.ts';

// An XSLT 1.0 processor for the common core of the language: templates with
// match patterns, modes and priorities, apply-templates, call-template,
// parameters and variables, for-each with sort, if, choose, value-of, copy,
// copy-of, element, attribute, text, comment, processing-instruction,
// number (value and simple counting), message and keys. Not supported:
// xsl:import, xsl:include, document(), attribute sets and extension elements.
// Variables holding result tree fragments can be used as node-sets.

interface Template { match?: { pattern: Expr; priority: number }[]; name?: string; mode: string; body: XNode; order: number; params: XNode[] }

interface Output { method: 'xml' | 'html' | 'text' | ''; indent: boolean; indentSet?: boolean; omitDeclaration: boolean; doctypePublic?: string; doctypeSystem?: string; encoding: string; standalone?: string }

const HTML_VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const MAX_DEPTH = 1000;

class Processor {
  xsl = 'xsl';
  templates: Template[] = [];
  named = new Map<string, Template>();
  globals = new Map<string, Value>();
  globalDecls: XNode[] = [];
  keys = new Map<string, { match: Expr; use: Expr }[]>();
  keyIndex = new Map<string, Map<string, XNode[]>>();
  strip: string[] = [];
  preserve: string[] = [];
  output: Output = { method: '', indent: false, omitDeclaration: false, encoding: 'UTF-8' };
  messages: string[] = [];
  excluded = new Set<string>();
  matchCache = new Map<Expr, Set<XNode>>();
  exprCache = new Map<string, Expr>();
  source!: XNode;
  depth = 0;
  ids = new Map<XNode, string>();
  /** Prefixes for name tests in expressions: those declared on the stylesheet element. */
  namespaces = new Map<string, string>();

  constructor(sheet: XNode) {
    const root = sheet.children.find((n) => n.kind === 'element');
    if (!root) throw new ToolError('The stylesheet has no root element');
    this.namespaces = inScope(root);
    const prefix = [...inScope(root)].find(([, uri]) => uri === XSLT_NS)?.[0];
    if (prefix === undefined) throw new ToolError(`The stylesheet does not declare the XSLT namespace (xmlns:xsl="${XSLT_NS}")`);
    this.xsl = prefix;
    if (!['stylesheet', 'transform'].includes(this.local(root))) {
      // A literal result element used as the whole stylesheet (XSLT 1.0 section 2.3).
      this.templates.push({ match: [{ pattern: parseXPath('/'), priority: 0.5 }], mode: '', body: { ...makeNode('element', 'xsl:template'), children: [root] }, order: 0, params: [] });
      return;
    }
    const version = root.attributes.find((a) => a.name === 'version')?.value;
    if (version && Number(version) > 1) this.messages.push(`note: the stylesheet says version ${version}; it is run as XSLT 1.0`);
    for (const p of (attr(root, 'exclude-result-prefixes') ?? '').split(/\s+/).filter(Boolean)) this.excluded.add(p === '#default' ? '' : p);
    for (const p of (attr(root, 'extension-element-prefixes') ?? '').split(/\s+/).filter(Boolean)) this.excluded.add(p === '#default' ? '' : p);
    let order = 0;
    for (const child of root.children) {
      if (child.kind !== 'element' || !this.isXsl(child)) continue;
      const name = this.local(child);
      switch (name) {
        case 'template': {
          const t: Template = { mode: attr(child, 'mode') ?? '', body: child, order: order++, params: child.children.filter((c) => c.kind === 'element' && this.isXsl(c, 'param')) };
          const match = attr(child, 'match');
          if (match !== undefined) {
            const priority = attr(child, 'priority');
            t.match = splitUnion(parseXPath(match)).map((pattern) => ({ pattern: anchor(pattern), priority: priority !== undefined ? Number(priority) : defaultPriority(pattern) }));
          }
          const tname = attr(child, 'name');
          if (tname) { t.name = tname; this.named.set(tname, t); }
          if (match === undefined && !tname) throw new ToolError('An xsl:template needs a match or a name attribute');
          this.templates.push(t);
          break;
        }
        case 'variable': case 'param': this.globalDecls.push(child); break;
        case 'output': {
          const method = attr(child, 'method');
          if (method && !['xml', 'html', 'text'].includes(method)) throw new ToolError(`xsl:output method="${method}" is not supported; use xml, html or text`);
          this.output = {
            method: (method as Output['method']) ?? this.output.method,
            indent: (attr(child, 'indent') ?? (this.output.indent ? 'yes' : 'no')) === 'yes',
            indentSet: this.output.indentSet || attr(child, 'indent') !== undefined,
            omitDeclaration: (attr(child, 'omit-xml-declaration') ?? (this.output.omitDeclaration ? 'yes' : 'no')) === 'yes',
            doctypePublic: attr(child, 'doctype-public') ?? this.output.doctypePublic,
            doctypeSystem: attr(child, 'doctype-system') ?? this.output.doctypeSystem,
            encoding: attr(child, 'encoding') ?? this.output.encoding,
            standalone: attr(child, 'standalone') ?? this.output.standalone,
          };
          break;
        }
        case 'strip-space': this.strip.push(...(attr(child, 'elements') ?? '').split(/\s+/).filter(Boolean)); break;
        case 'preserve-space': this.preserve.push(...(attr(child, 'elements') ?? '').split(/\s+/).filter(Boolean)); break;
        case 'key': {
          const [kname, match, use] = [attr(child, 'name'), attr(child, 'match'), attr(child, 'use')];
          if (!kname || !match || !use) throw new ToolError('xsl:key needs name, match and use');
          const list = this.keys.get(kname) ?? [];
          list.push({ match: anchor(parseXPath(match)), use: parseXPath(use) });
          this.keys.set(kname, list);
          break;
        }
        case 'import': case 'include': throw new ToolError(`xsl:${name} is not supported: paste the other stylesheet's templates into this one`);
        case 'attribute-set': throw new ToolError('xsl:attribute-set is not supported');
        case 'decimal-format': case 'namespace-alias': break;
        default: throw new ToolError(`xsl:${name} is not allowed at the top level of a stylesheet`);
      }
    }
  }

  local = (n: XNode) => localName(n.name);
  isXsl(n: XNode, name?: string): boolean {
    if (n.kind !== 'element') return false;
    const at = n.name.indexOf(':');
    const prefix = at < 0 ? '' : n.name.slice(0, at);
    if (prefix !== this.xsl) return false;
    return name === undefined || localName(n.name) === name;
  }

  xpath(text: string): Expr {
    let e = this.exprCache.get(text);
    if (!e) { e = parseXPath(text); this.exprCache.set(text, e); }
    return e;
  }

  context(node: XNode, position: number, size: number, variables: Map<string, Value>): Context {
    return { node, position, size, variables, functions: this.functions(node), namespaces: this.namespaces };
  }

  functions(current: XNode): Context['functions'] {
    return {
      current: () => [current],
      key: (_ctx, args) => {
        const [name, value] = args;
        const keyName = toStringValue(name!);
        if (!this.keys.has(keyName)) throw new ToolError(`key(): no xsl:key is named "${keyName}"`);
        const index = this.index(keyName);
        const wanted = isNodeSet(value!) ? value.map(stringValue) : [toStringValue(value!)];
        return sortNodes(wanted.flatMap((v) => index.get(v) ?? []));
      },
      'generate-id': (ctx, args) => {
        const node = args.length ? (isNodeSet(args[0]!) ? args[0][0] : undefined) : ctx.node;
        if (!node) return '';
        let id = this.ids.get(node);
        if (!id) { id = `id${this.ids.size + 1}`; this.ids.set(node, id); }
        return id;
      },
      'system-property': (_ctx, args) => {
        const name = toStringValue(args[0]!);
        return name === 'xsl:version' ? 1 : name === 'xsl:vendor' ? 'Gruntkit' : name === 'xsl:vendor-url' ? 'https://gruntkit.com' : '';
      },
      'element-available': (_ctx, args) => ['apply-templates', 'call-template', 'for-each', 'value-of', 'copy', 'copy-of', 'if', 'choose', 'element', 'attribute', 'text', 'comment', 'variable', 'param', 'sort', 'number', 'message', 'processing-instruction'].includes(localName(toStringValue(args[0]!))),
      'function-available': (_ctx, args) => !['document', 'format-number', 'unparsed-entity-uri'].includes(toStringValue(args[0]!)),
      'format-number': (_ctx, args) => formatNumber(toNumber(args[0]!), toStringValue(args[1]!)),
      document: () => { throw new ToolError('document() is not supported: everything must be in the one input document'); },
    };
  }

  index(name: string): Map<string, XNode[]> {
    let index = this.keyIndex.get(name);
    if (index) return index;
    index = new Map();
    for (const { match, use } of this.keys.get(name)!) {
      for (const node of this.matches(match)) {
        const v = evaluate(use, this.context(node, 1, 1, this.globals));
        for (const s of isNodeSet(v) ? v.map(stringValue) : [toStringValue(v)]) {
          const list = index.get(s) ?? [];
          list.push(node);
          index.set(s, list);
        }
      }
    }
    this.keyIndex.set(name, index);
    return index;
  }

  /** Every source node a pattern matches, worked out once per pattern. */
  matches(pattern: Expr): Set<XNode> {
    let set = this.matchCache.get(pattern);
    if (!set) {
      const v = evaluate(pattern, this.context(this.source, 1, 1, this.globals));
      set = new Set(isNodeSet(v) ? v : []);
      this.matchCache.set(pattern, set);
    }
    return set;
  }

  stripSource(node: XNode): void {
    const strips = (el: XNode) => {
      const test = (list: string[]) => list.some((t) => t === '*' || t === el.name || (t.endsWith(':*') && el.name.startsWith(t.slice(0, -1))));
      if (el.attributes.some((a) => a.name === 'xml:space' && a.value === 'preserve')) return false;
      return test(this.strip) && !test(this.preserve);
    };
    for (const child of node.children) if (child.kind === 'element') this.stripSource(child);
    if (node.kind === 'element' && strips(node)) node.children = node.children.filter((c) => c.kind !== 'text' || c.value.trim() !== '');
  }

  run(source: XNode): { tree: XNode; messages: string[] } {
    this.source = source;
    if (this.strip.length) { this.stripSource(source); number(source); }
    const out = makeNode('root');
    for (const decl of this.globalDecls) {
      const name = attr(decl, 'name')!;
      this.globals.set(name, this.variableValue(decl, source, 1, 1, this.globals));
    }
    this.applyTemplates([source], '', this.globals, new Map(), out);
    return { tree: out, messages: this.messages };
  }

  variableValue(decl: XNode, node: XNode, position: number, size: number, vars: Map<string, Value>): Value {
    const select = attr(decl, 'select');
    if (select !== undefined) return evaluate(this.xpath(select), this.context(node, position, size, vars));
    if (decl.children.length === 0) return '';
    const fragment = makeNode('root');
    this.body(decl, node, position, size, new Map(vars), fragment);
    number(fragment);
    return [fragment];
  }

  findTemplate(node: XNode, mode: string): Template | undefined {
    let best: { t: Template; priority: number } | undefined;
    for (const t of this.templates) {
      if (t.mode !== mode || !t.match) continue;
      for (const m of t.match) {
        if (!this.matches(m.pattern).has(node)) continue;
        if (!best || m.priority > best.priority || (m.priority === best.priority && t.order >= best.t.order)) best = { t, priority: m.priority };
      }
    }
    return best?.t;
  }

  applyTemplates(nodes: XNode[], mode: string, vars: Map<string, Value>, params: Map<string, Value>, out: XNode): void {
    nodes.forEach((node, i) => {
      const t = this.findTemplate(node, mode);
      if (t) { this.instantiate(t, node, i + 1, nodes.length, params, out); return; }
      // Built-in rules.
      if (node.kind === 'root' || node.kind === 'element') this.applyTemplates(node.children, mode, vars, params, out);
      else if (node.kind === 'text' || node.kind === 'attribute') addText(out, node.value);
    });
  }

  instantiate(t: Template, node: XNode, position: number, size: number, params: Map<string, Value>, out: XNode): void {
    if (++this.depth > MAX_DEPTH) throw new ToolError(`Templates call each other more than ${MAX_DEPTH} deep; is there endless recursion?`);
    const vars = new Map(this.globals);
    for (const p of t.params) {
      const name = attr(p, 'name')!;
      vars.set(name, params.has(name) ? params.get(name)! : this.variableValue(p, node, position, size, vars));
    }
    this.body(t.body, node, position, size, vars, out);
    this.depth--;
  }

  withParams(el: XNode, node: XNode, position: number, size: number, vars: Map<string, Value>): Map<string, Value> {
    const params = new Map<string, Value>();
    for (const c of el.children) if (this.isXsl(c, 'with-param')) params.set(attr(c, 'name')!, this.variableValue(c, node, position, size, vars));
    return params;
  }

  sorted(el: XNode, nodes: XNode[], vars: Map<string, Value>): XNode[] {
    const sorts = el.children.filter((c) => this.isXsl(c, 'sort'));
    if (!sorts.length) return nodes;
    const keys = nodes.map((n, i) => sorts.map((s) => {
      const v = toStringValue(evaluate(this.xpath(attr(s, 'select') ?? '.'), this.context(n, i + 1, nodes.length, vars)));
      return (this.avt(attr(s, 'data-type') ?? 'text', n, i + 1, nodes.length, vars)) === 'number' ? toNumber(v) : v;
    }));
    const orders = sorts.map((s) => (attr(s, 'order') ?? 'ascending') === 'descending' ? -1 : 1);
    const caseOrders = sorts.map((s) => attr(s, 'case-order') ?? 'upper-first');
    const index = nodes.map((_, i) => i);
    index.sort((a, b) => {
      for (let k = 0; k < sorts.length; k++) {
        const [x, y] = [keys[a]![k]!, keys[b]![k]!];
        let c: number;
        if (typeof x === 'number' && typeof y === 'number') c = Number.isNaN(x) ? (Number.isNaN(y) ? 0 : -1) : Number.isNaN(y) ? 1 : x - y;
        else {
          const [sx, sy] = [String(x), String(y)];
          c = sx.localeCompare(sy, 'en', { sensitivity: 'base' }) || (sx === sy ? 0 : caseOrders[k] === 'upper-first' ? (sx < sy ? -1 : 1) : sx < sy ? 1 : -1);
        }
        if (c !== 0) return c * orders[k]!;
      }
      return a - b;
    });
    return index.map((i) => nodes[i]!);
  }

  /** An attribute value template: text with {expression} parts. */
  avt(text: string, node: XNode, position: number, size: number, vars: Map<string, Value>): string {
    let out = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (ch === '{' && text[i + 1] === '{') { out += '{'; i++; continue; }
      if (ch === '}' && text[i + 1] === '}') { out += '}'; i++; continue; }
      if (ch === '{') {
        const end = text.indexOf('}', i);
        if (end < 0) throw new ToolError(`An attribute value template "${text}" has an unclosed {`);
        out += toStringValue(evaluate(this.xpath(text.slice(i + 1, end)), this.context(node, position, size, vars)));
        i = end;
        continue;
      }
      out += ch;
    }
    return out;
  }

  body(parent: XNode, node: XNode, position: number, size: number, vars: Map<string, Value>, out: XNode): void {
    const scope = new Map(vars);
    for (const child of parent.children) {
      if (child.kind === 'text') { if (child.value.trim() !== '') addText(out, child.value); continue; }
      if (child.kind !== 'element') continue;
      if (this.isXsl(child)) this.instruction(child, node, position, size, scope, out);
      else this.literal(child, node, position, size, scope, out);
    }
  }

  literal(el: XNode, node: XNode, position: number, size: number, vars: Map<string, Value>, out: XNode): void {
    const made = makeNode('element', el.name);
    for (const [prefix, uri] of inScope(el)) {
      if (prefix === 'xml' || uri === XSLT_NS || this.excluded.has(prefix)) continue;
      made.namespaces.push([prefix, uri]);
    }
    for (const a of el.attributes) {
      if (a.name.startsWith(`${this.xsl}:`)) continue;
      addAttribute(made, a.name, this.avt(a.value, node, position, size, vars));
    }
    append(out, made);
    this.body(el, node, position, size, vars, made);
  }

  instruction(el: XNode, node: XNode, position: number, size: number, vars: Map<string, Value>, out: XNode): void {
    const name = this.local(el);
    const sel = (fallback?: string) => {
      const select = attr(el, 'select') ?? fallback;
      if (select === undefined) throw new ToolError(`xsl:${name} needs a select attribute`);
      return evaluate(this.xpath(select), this.context(node, position, size, vars));
    };
    switch (name) {
      case 'apply-templates': {
        const v = sel('node()');
        if (!isNodeSet(v)) throw new ToolError('xsl:apply-templates select must give a node-set');
        this.applyTemplates(this.sorted(el, v, vars), attr(el, 'mode') ?? '', vars, this.withParams(el, node, position, size, vars), out);
        return;
      }
      case 'call-template': {
        const tname = attr(el, 'name')!;
        const t = this.named.get(tname);
        if (!t) throw new ToolError(`xsl:call-template: no template is named "${tname}"`);
        this.instantiate(t, node, position, size, this.withParams(el, node, position, size, vars), out);
        return;
      }
      case 'for-each': {
        const v = sel();
        if (!isNodeSet(v)) throw new ToolError('xsl:for-each select must give a node-set');
        const list = this.sorted(el, v, vars);
        list.forEach((n, i) => this.body({ ...el, children: el.children.filter((c) => !this.isXsl(c, 'sort')) }, n, i + 1, list.length, vars, out));
        return;
      }
      case 'value-of': addText(out, toStringValue(sel())); return;
      case 'copy-of': {
        const v = sel();
        if (isNodeSet(v)) for (const n of v) copyDeep(n, out);
        else addText(out, toStringValue(v));
        return;
      }
      case 'copy': {
        if (node.kind === 'element') {
          const made = makeNode('element', node.name);
          for (const [prefix, uri] of inScope(node)) if (prefix !== 'xml') made.namespaces.push([prefix, uri]);
          append(out, made);
          this.body(el, node, position, size, vars, made);
        } else if (node.kind === 'root') this.body(el, node, position, size, vars, out);
        else copyDeep(node, out);
        return;
      }
      case 'if': if (toBoolean(evaluate(this.xpath(attr(el, 'test') ?? fail('xsl:if needs a test')), this.context(node, position, size, vars)))) this.body(el, node, position, size, vars, out); return;
      case 'choose': {
        for (const c of el.children) {
          if (this.isXsl(c, 'when')) {
            if (toBoolean(evaluate(this.xpath(attr(c, 'test') ?? fail('xsl:when needs a test')), this.context(node, position, size, vars)))) { this.body(c, node, position, size, vars, out); return; }
          } else if (this.isXsl(c, 'otherwise')) { this.body(c, node, position, size, vars, out); return; }
        }
        return;
      }
      case 'text': addText(out, el.children.map((c) => c.value).join('')); return;
      case 'element': {
        const ename = this.avt(attr(el, 'name') ?? fail('xsl:element needs a name'), node, position, size, vars);
        const made = makeNode('element', ename);
        const ns = attr(el, 'namespace');
        if (ns !== undefined) { const uri = this.avt(ns, node, position, size, vars); const at = ename.indexOf(':'); made.namespaces.push([at < 0 ? '' : ename.slice(0, at), uri]); }
        append(out, made);
        this.body(el, node, position, size, vars, made);
        return;
      }
      case 'attribute': {
        const aname = this.avt(attr(el, 'name') ?? fail('xsl:attribute needs a name'), node, position, size, vars);
        const holder = makeNode('root');
        this.body(el, node, position, size, vars, holder);
        if (out.kind !== 'element' || out.children.length) { this.messages.push(`warning: xsl:attribute "${aname}" was ignored: it must come before any content of its element`); return; }
        addAttribute(out, aname, stringValue(holder));
        return;
      }
      case 'comment': { const holder = makeNode('root'); this.body(el, node, position, size, vars, holder); append(out, makeNode('comment', '', stringValue(holder))); return; }
      case 'processing-instruction': {
        const holder = makeNode('root');
        this.body(el, node, position, size, vars, holder);
        append(out, makeNode('pi', this.avt(attr(el, 'name') ?? fail('xsl:processing-instruction needs a name'), node, position, size, vars), stringValue(holder)));
        return;
      }
      case 'variable': vars.set(attr(el, 'name') ?? fail('xsl:variable needs a name'), this.variableValue(el, node, position, size, vars)); return;
      // A template's parameters are bound when it is instantiated.
      case 'param': return;
      case 'message': {
        const holder = makeNode('root');
        this.body(el, node, position, size, vars, holder);
        this.messages.push(`message: ${stringValue(holder)}`);
        if (attr(el, 'terminate') === 'yes') throw new ToolError(`The stylesheet stopped with xsl:message terminate="yes": ${stringValue(holder)}`);
        return;
      }
      case 'number': addText(out, this.number(el, node, position, size, vars)); return;
      case 'fallback': case 'sort': case 'with-param': return;
      case 'apply-imports': throw new ToolError('xsl:apply-imports is not supported (there is no xsl:import)');
      default: throw new ToolError(`xsl:${name} is not supported here`);
    }
  }

  number(el: XNode, node: XNode, position: number, size: number, vars: Map<string, Value>): string {
    let n: number;
    const value = attr(el, 'value');
    if (value !== undefined) n = Math.round(toNumber(evaluate(this.xpath(value), this.context(node, position, size, vars))));
    else {
      const level = attr(el, 'level') ?? 'single';
      if (level !== 'single' && level !== 'any') throw new ToolError(`xsl:number level="${level}" is not supported; use single or any, or value`);
      const count = attr(el, 'count');
      const countSet = count ? this.matches(anchor(this.xpath(count))) : null;
      const counts = (n: XNode) => (countSet ? countSet.has(n) : n.kind === node.kind && n.name === node.name);
      if (level === 'single') {
        let target: XNode | null = node;
        while (target && !counts(target)) target = target.parent;
        if (!target || !target.parent) return '';
        n = target.parent.children.slice(0, target.parent.children.indexOf(target) + 1).filter(counts).length;
      } else {
        const all: XNode[] = [];
        const walk = (x: XNode) => { all.push(x); for (const c of x.children) walk(c); };
        walk(this.source);
        n = all.filter((x) => x.order <= node.order && counts(x)).length;
      }
    }
    const format = attr(el, 'format') ?? '1';
    return formatCounter(n, format);
  }
}

const fail = (message: string): never => { throw new ToolError(message); };
const attr = (el: XNode, name: string) => el.attributes.find((a) => a.name === name)?.value;

function splitUnion(e: Expr): Expr[] {
  return e.t === 'bin' && e.op === '|' ? [...splitUnion(e.l), ...splitUnion(e.r)] : [e];
}

/** A relative pattern matches at any depth: "item" is evaluated as //item from the root. */
function anchor(pattern: Expr): Expr {
  if (pattern.t === 'bin' && pattern.op === '|') return { ...pattern, l: anchor(pattern.l), r: anchor(pattern.r) };
  if (pattern.t === 'path' && !pattern.absolute && !pattern.start) {
    return { t: 'path', absolute: true, steps: [{ axis: 'descendant-or-self', test: { type: 'node' }, preds: [] }, ...pattern.steps] };
  }
  return pattern;
}

/** Default template priority (XSLT 1.0 section 5.5). */
function defaultPriority(pattern: Expr): number {
  if (pattern.t !== 'path' || pattern.absolute || pattern.start || pattern.steps.length !== 1) return pattern.t === 'path' && pattern.absolute && pattern.steps.length === 0 ? -0.5 : 0.5;
  const step = pattern.steps[0]!;
  if (step.preds.length) return 0.5;
  if (step.test.type === 'name') return step.test.name === '*' ? -0.5 : step.test.name.endsWith(':*') ? -0.25 : 0;
  if (step.test.type === 'pi' && step.test.target !== undefined) return 0;
  return -0.5;
}

function append(out: XNode, node: XNode): void {
  node.parent = out;
  out.children.push(node);
}

function addText(out: XNode, text: string): void {
  if (text === '') return;
  const last = out.children[out.children.length - 1];
  if (last?.kind === 'text') last.value += text;
  else append(out, makeNode('text', '', text));
}

function addAttribute(el: XNode, name: string, value: string): void {
  const existing = el.attributes.find((a) => a.name === name);
  if (existing) { existing.value = value; return; }
  const a = makeNode('attribute', name, value);
  a.parent = el;
  el.attributes.push(a);
}

function copyDeep(node: XNode, out: XNode): void {
  if (node.kind === 'root') { for (const c of node.children) copyDeep(c, out); return; }
  if (node.kind === 'attribute') { if (out.kind === 'element') addAttribute(out, node.name, node.value); return; }
  if (node.kind === 'text') { addText(out, node.value); return; }
  const made = makeNode(node.kind, node.name, node.value);
  if (node.kind === 'element') {
    for (const [prefix, uri] of inScope(node)) if (prefix !== 'xml') made.namespaces.push([prefix, uri]);
    for (const a of node.attributes) addAttribute(made, a.name, a.value);
  }
  append(out, made);
  for (const c of node.children) copyDeep(c, made);
}

function formatCounter(n: number, format: string): string {
  const token = /[0-9A-Za-z]+/.exec(format)?.[0] ?? '1';
  const [before, after] = [format.slice(0, format.indexOf(token)), format.slice(format.indexOf(token) + token.length)];
  let body: string;
  if (/^0*1$/.test(token)) body = String(n).padStart(token.length, '0');
  else if (token === 'a' || token === 'A') {
    let s = '';
    for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s;
    body = token === 'A' ? s.toUpperCase() : s;
  } else if (token === 'i' || token === 'I') {
    const table: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let s = '';
    let k = n;
    for (const [v, r] of table) while (k >= v) { s += r; k -= v; }
    body = token === 'I' ? s.toUpperCase() : s;
  } else body = String(n);
  return before + body + after;
}

/** format-number() for the default decimal format: patterns such as #,##0.00 and 0.0%. */
function formatNumber(n: number, pattern: string): string {
  if (Number.isNaN(n)) return 'NaN';
  const [positive, negative] = pattern.split(';');
  const pat = n < 0 && negative ? negative : positive!;
  const prefix = /^[^#0,.]*/.exec(pat)![0];
  const suffix = /[^#0,.]*$/.exec(pat)![0];
  const core = pat.slice(prefix.length, pat.length - suffix.length);
  let value = Math.abs(n);
  if (suffix.includes('%')) value *= 100;
  if (!Number.isFinite(value)) return `${n < 0 && !negative ? '-' : ''}${prefix}Infinity${suffix}`;
  const [intPart, fracPart = ''] = core.split('.');
  const minFrac = (fracPart.match(/0/g) ?? []).length;
  const maxFrac = fracPart.length;
  const minInt = (intPart!.match(/0/g) ?? []).length;
  const group = intPart!.includes(',') ? intPart!.length - intPart!.lastIndexOf(',') - 1 : 0;
  let [whole, frac = ''] = value.toFixed(maxFrac).split('.');
  frac = frac.replace(/0+$/, '').padEnd(minFrac, '0');
  whole = whole!.replace(/^0+/, '').padStart(minInt, '0');
  if (group > 0) whole = whole.replace(new RegExp(`\\B(?=(\\d{${group}})+(?!\\d))`, 'g'), ',');
  return `${n < 0 && !negative ? '-' : ''}${prefix}${whole}${frac ? `.${frac}` : ''}${suffix}`;
}

// ------------------------------------------------------------------ serialisation

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function serializeTree(tree: XNode, output: Output): { text: string; method: string } {
  const firstElement = tree.children.find((c) => c.kind === 'element');
  const onlyWhitespaceBefore = tree.children.slice(0, firstElement ? tree.children.indexOf(firstElement) : 0).every((c) => c.kind === 'text' && c.value.trim() === '');
  const method = output.method || (firstElement && firstElement.name.toLowerCase() === 'html' && !firstElement.name.includes(':') && onlyWhitespaceBefore ? 'html' : 'xml');
  if (method === 'text') return { text: stringValue(tree), method };
  const html = method === 'html';
  const lines: string[] = [];
  if (!html && !output.omitDeclaration) lines.push(`<?xml version="1.0" encoding="${output.encoding}"${output.standalone ? ` standalone="${output.standalone}"` : ''}?>`);
  if (firstElement && (output.doctypeSystem || (html && output.doctypePublic))) {
    lines.push(`<!DOCTYPE ${firstElement.name}${output.doctypePublic ? ` PUBLIC "${output.doctypePublic}"` : ' SYSTEM'}${output.doctypeSystem ? ` "${output.doctypeSystem}"` : ''}>`);
  }
  // The html method indents unless told not to (XSLT 1.0 section 16.2).
  const indent = html ? output.indentSet ? output.indent : true : output.indent;
  const write = (node: XNode, depth: number, declared: Map<string, string>): string => {
    switch (node.kind) {
      case 'text': return node.parent?.kind === 'element' && html && ['script', 'style'].includes(node.parent.name.toLowerCase()) ? node.value : escapeText(node.value);
      case 'comment': return `<!--${node.value}-->`;
      case 'pi': return html ? `<?${node.name} ${node.value}>` : `<?${node.name}${node.value ? ` ${node.value}` : ''}?>`;
      case 'element': {
        const scope = new Map(declared);
        const decls: string[] = [];
        for (const [prefix, uri] of node.namespaces) {
          if (scope.get(prefix) === uri || (prefix === '' && uri === '' && !scope.has(''))) continue;
          // Only declare a prefix that this element or its attributes or descendants use.
          if (prefix !== '' && !usesPrefix(node, prefix)) continue;
          if (prefix === '' && !usesDefault(node)) continue;
          scope.set(prefix, uri);
          decls.push(` ${prefix ? `xmlns:${prefix}` : 'xmlns'}="${escapeAttribute(uri)}"`);
        }
        const attrs = node.attributes.map((a) => ` ${a.name}="${html ? a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;') : escapeAttribute(a.value)}"`).join('');
        const open = `<${node.name}${decls.join('')}${attrs}`;
        if (node.children.length === 0) {
          if (html) return HTML_VOID.has(node.name.toLowerCase()) ? `${open}>` : `${open}></${node.name}>`;
          return `${open}/>`;
        }
        const blockChildren = indent && node.children.every((c) => c.kind !== 'text' || c.value.trim() === '') ;
        if (blockChildren) {
          const pad = '  '.repeat(depth + 1);
          const inner = node.children.filter((c) => c.kind !== 'text').map((c) => `\n${pad}${write(c, depth + 1, scope)}`).join('');
          return `${open}>${inner}\n${'  '.repeat(depth)}</${node.name}>`;
        }
        return `${open}>${node.children.map((c) => write(c, depth + 1, scope)).join('')}</${node.name}>`;
      }
      default: return '';
    }
  };
  const top = tree.children.map((c) => write(c, 0, new Map([['', '']]))).filter((s) => !(indent && s.trim() === '')).join(indent ? '\n' : '');
  if (lines.length) return { text: `${lines.join('\n')}\n${top}`, method };
  return { text: top, method };
}

/** Whether the element or anything inside it uses the prefix, so its declaration is worth writing here. */
function usesPrefix(node: XNode, prefix: string): boolean {
  if (node.name.startsWith(`${prefix}:`) || node.attributes.some((a) => a.name.startsWith(`${prefix}:`))) return true;
  return node.children.some((c) => c.kind === 'element' && usesPrefix(c, prefix));
}

function usesDefault(node: XNode): boolean {
  return !node.name.includes(':') || node.children.some((c) => c.kind === 'element' && usesDefault(c));
}

// XPath 2.0 functions people reach for most, to say why they are missing here.
const XPATH2_FUNCTIONS = new Set(['upper-case', 'lower-case', 'replace', 'matches', 'tokenize', 'ends-with', 'string-join', 'format-date',
  'format-dateTime', 'current-date', 'current-dateTime', 'distinct-values', 'max', 'min', 'avg', 'abs', 'exists', 'empty', 'index-of', 'reverse', 'subsequence']);

/** An error from a 2.0 or 3.0 stylesheet, or a 2.0 function, with what this tool supports added. */
function versionHint(error: unknown, sheet: XNode): unknown {
  if (!(error instanceof ToolError)) return error;
  const root = sheet.children.find((n) => n.kind === 'element');
  const version = Number(root?.attributes.find((a) => a.name === 'version')?.value);
  const fn = /unknown function ([\w.-]+)\(\)/.exec(error.message)?.[1];
  const known2 = fn !== undefined && XPATH2_FUNCTIONS.has(fn);
  if (!(version >= 2) && !known2) return error;
  const parts = [error.message.replace(/\.$/, '')];
  parts.push(version >= 2
    ? `This tool runs XSLT 1.0 with XPath 1.0; the stylesheet declares version ${root!.attributes.find((a) => a.name === 'version')!.value}, and XSLT 2.0 and 3.0 are not supported`
    : 'This tool runs XSLT 1.0 with XPath 1.0');
  if (known2) {
    const instead = fn === 'upper-case' ? ' (in 1.0, use translate(., \'abcdefghijklmnopqrstuvwxyz\', \'ABCDEFGHIJKLMNOPQRSTUVWXYZ\'))'
      : fn === 'lower-case' ? ' (in 1.0, use translate(., \'ABCDEFGHIJKLMNOPQRSTUVWXYZ\', \'abcdefghijklmnopqrstuvwxyz\'))' : '';
    parts.push(`${fn}() is an XPath 2.0 function${instead}`);
  }
  return new ToolError(parts.join('. '));
}

export function transform(xmlText: string, xslText: string): { text: string; method: string; messages: string[] } {
  const sheet = parseDocument(xslText, 'stylesheet');
  let processor: Processor;
  try { processor = new Processor(sheet); } catch (error) { throw versionHint(error, sheet); }
  const source = parseDocument(xmlText, 'XML document');
  let run: ReturnType<Processor['run']>;
  try {
    run = processor.run(source);
  } catch (error) {
    // Deep recursion can exhaust the stack before the template depth limit is reached.
    if (error instanceof RangeError) throw new ToolError(`Templates call each other too deeply (${processor.depth} levels when the stack ran out); is there endless recursion?`);
    throw versionHint(error, sheet);
  }
  const { tree, messages } = run;
  const { text, method } = serializeTree(tree, processor.output);
  return { text, method, messages };
}
