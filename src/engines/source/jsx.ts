import { ToolError, type Engine } from '../../registry.ts';
import { setOwn } from '../data/json-tools.ts';
import { depthGuard } from '../json-deep.ts';
import { decodeEntities } from '../text/html.ts';

// HTML and SVG to JSX, and CSS declarations to JavaScript style objects.
//
// The HTML is read as a fragment: tags, attributes, text, comments and raw
// text elements (script, style, textarea). Elements whose end tag HTML lets
// you leave out (li, p, td, option, ...) are closed where the browser would
// close them; any other unclosed or stray tag is an error, since guessing
// would change the tree.

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
/** Elements whose white space shows on the page (CSS white-space: pre); JSX would collapse it. */
const PREFORMATTED = new Set(['pre', 'listing', 'xmp', 'plaintext']);
/** HTML boolean attributes: present means true, whatever the value (checked="checked"), so JSX gets the bare name. */
const BOOLEAN_ATTRS = new Set('allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nomodule novalidate open playsinline readonly required reversed selected'.split(' '));
/** Elements closed by the start of a sibling in this list, or by their parent's end. */
const OPTIONAL_END: Record<string, string[]> = {
  li: ['li'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], option: ['option', 'optgroup'], optgroup: ['optgroup'], tr: ['tr', 'tbody', 'tfoot'],
  td: ['td', 'th', 'tr', 'tbody', 'tfoot'], th: ['td', 'th', 'tr', 'tbody', 'tfoot'], thead: ['tbody', 'tfoot'], tbody: ['tbody', 'tfoot'],
  p: 'address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'.split(' '),
};

interface El { type: 'el'; name: string; /** The name compared when matching end tags. */ key: string; attrs: [string, string | null][]; children: Node[] }
type Node = El | { type: 'text'; text: string } | { type: 'comment'; text: string };

export function parseFragment(html: string, xml: boolean): Node[] {
  const root: El = { type: 'el', name: '#root', key: '#root', attrs: [], children: [] };
  const stack: El[] = [root];
  let pos = 0;
  const line = (at: number) => html.slice(0, at).split('\n').length;
  const top = () => stack[stack.length - 1]!;
  const close = (name: string, at: number) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i]!.key === name) { stack.length = i; return; }
      const open = stack[i]!.key;
      if (!OPTIONAL_END[open] || xml) throw new ToolError(`Line ${line(at)}: </${name}> closes <${name}>, but <${open}> inside it is still open`);
    }
    throw new ToolError(`Line ${line(at)}: </${name}> has no matching <${name}>`);
  };
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    const end = lt < 0 ? html.length : lt;
    if (end > pos) top().children.push({ type: 'text', text: html.slice(pos, end) });
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const stop = html.indexOf('-->', lt + 4);
      if (stop < 0) throw new ToolError(`Line ${line(lt)}: a comment is never closed with -->`);
      top().children.push({ type: 'comment', text: html.slice(lt + 4, stop) });
      pos = stop + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const stop = html.indexOf(']]>', lt);
      if (stop < 0) throw new ToolError(`Line ${line(lt)}: a CDATA section is never closed`);
      top().children.push({ type: 'text', text: html.slice(lt + 9, stop).replace(/&/g, '&amp;').replace(/</g, '&lt;') });
      pos = stop + 3;
      continue;
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const stop = html.indexOf('>', lt);
      pos = stop < 0 ? html.length : stop + 1;
      continue;
    }
    const closing = html[lt + 1] === '/';
    const nameMatch = /^[A-Za-z][^\s/>]*/.exec(html.slice(lt + (closing ? 2 : 1)));
    if (!nameMatch) {
      top().children.push({ type: 'text', text: '&lt;' });
      pos = lt + 1;
      continue;
    }
    const rawName = nameMatch[0];
    const name = xml ? rawName : rawName.toLowerCase();
    let i = lt + (closing ? 2 : 1) + rawName.length;
    if (closing) {
      const stop = html.indexOf('>', i);
      if (stop < 0) throw new ToolError(`Line ${line(lt)}: </${rawName} is never closed with >`);
      pos = stop + 1;
      if (!xml && VOID.has(name)) continue;
      close(name, lt);
      continue;
    }
    const attrs: [string, string | null][] = [];
    let selfClosing = false;
    for (;;) {
      while (/\s/.test(html[i] ?? '')) i++;
      if (i >= html.length) throw new ToolError(`Line ${line(lt)}: the tag <${rawName}> is never closed with >`);
      if (html[i] === '>') { i++; break; }
      if (html.startsWith('/>', i)) { selfClosing = true; i += 2; break; }
      if (html[i] === '/') { i++; continue; }
      const m = /^[^\s/>=]+/.exec(html.slice(i))!;
      const attr = m[0];
      i += attr.length;
      while (/\s/.test(html[i] ?? '')) i++;
      let value: string | null = null;
      if (html[i] === '=') {
        i++;
        while (/\s/.test(html[i] ?? '')) i++;
        const q = html[i];
        if (q === '"' || q === "'") {
          const stop = html.indexOf(q, i + 1);
          if (stop < 0) throw new ToolError(`Line ${line(lt)}: the value of ${attr} is never closed`);
          value = html.slice(i + 1, stop);
          i = stop + 1;
        } else {
          const v = /^[^\s>]*/.exec(html.slice(i))![0];
          value = v;
          i += v.length;
        }
      }
      if (!attrs.some(([k]) => k === attr)) attrs.push([xml ? attr : attr.toLowerCase().startsWith('data-') || attr.toLowerCase().startsWith('aria-') ? attr.toLowerCase() : attr, value]);
    }
    pos = i;
    // Optional end tags: a new sibling closes the open one.
    if (!xml) {
      while (stack.length > 1 && OPTIONAL_END[top().key]?.includes(name)) stack.pop();
    }
    // SVG inside HTML keeps its camelCase names (linearGradient, clipPath).
    const inSvg = name === 'svg' || stack.some((open) => open.key === 'svg');
    const el: El = { type: 'el', name: xml || inSvg ? rawName : name, key: name, attrs, children: [] };
    top().children.push(el);
    if (selfClosing || (!xml && VOID.has(name))) continue;
    if (!xml && RAW.has(name)) {
      const stop = html.toLowerCase().indexOf(`</${name}`, pos);
      if (stop < 0) throw new ToolError(`Line ${line(lt)}: <${name}> is never closed`);
      const text = html.slice(pos, stop);
      if (text) el.children.push({ type: 'text', text });
      pos = html.indexOf('>', stop) + 1 || html.length;
      continue;
    }
    stack.push(el);
  }
  for (let i = stack.length - 1; i > 0; i--) {
    if (!OPTIONAL_END[stack[i]!.key] || xml) throw new ToolError(`<${stack[i]!.name}> is never closed; add </${stack[i]!.name}>`);
  }
  return root.children;
}

// ------------------------------------------------------------------ attributes

const RENAME: Record<string, string> = Object.fromEntries([
  'acceptCharset:accept-charset', 'accessKey', 'allowFullScreen', 'autoComplete', 'autoFocus', 'autoPlay', 'cellPadding', 'cellSpacing', 'charSet',
  'className:class', 'colSpan', 'contentEditable', 'contextMenu', 'crossOrigin', 'dateTime', 'encType', 'enterKeyHint', 'fetchPriority', 'formAction', 'formEncType',
  'formMethod', 'formNoValidate', 'formTarget', 'frameBorder', 'hrefLang', 'htmlFor:for', 'httpEquiv:http-equiv', 'inputMode', 'itemProp', 'itemScope', 'itemType',
  'marginHeight', 'marginWidth', 'maxLength', 'mediaGroup', 'minLength', 'noModule', 'noValidate', 'playsInline', 'readOnly', 'referrerPolicy', 'rowSpan',
  'spellCheck', 'srcDoc', 'srcLang', 'srcSet', 'tabIndex', 'useMap', 'popoverTarget', 'popoverTargetAction',
].map((entry) => {
  const [jsx, html] = entry.split(':');
  return [html ?? jsx!.toLowerCase(), jsx!];
}));
/** SVG attributes whose JSX name is not simply the camelCase form. */
const SVG_RENAME: Record<string, string> = { 'xlink:href': 'xlinkHref', 'xlink:title': 'xlinkTitle', 'xml:space': 'xmlSpace', 'xml:lang': 'xmlLang', 'xmlns:xlink': 'xmlnsXlink', class: 'className' };
const camel = (s: string) => s.replace(/[-:]([a-z])/g, (_, c: string) => c.toUpperCase());

/** "color: red; font-size: 12px" as [jsKey, value] pairs. */
export function styleEntries(css: string): { entries: [string, string][]; dropped: string[] } {
  const entries: [string, string][] = [];
  const dropped: string[] = [];
  let depth = 0, quote = '', start = 0;
  const parts: string[] = [];
  for (let i = 0; i < css.length; i++) {
    const c = css[i]!;
    if (quote) { if (c === quote && css[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ';' && depth === 0) { parts.push(css.slice(start, i)); start = i + 1; }
  }
  parts.push(css.slice(start));
  for (const part of parts.map((p) => p.replace(/\/\*[\s\S]*?\*\//g, '').trim()).filter(Boolean)) {
    const colon = part.indexOf(':');
    if (colon <= 0) { dropped.push(part); continue; }
    const prop = part.slice(0, colon).trim();
    let value = part.slice(colon + 1).trim();
    if (/!\s*important$/i.test(value)) { dropped.push(`!important on ${prop}`); value = value.replace(/\s*!\s*important$/i, ''); }
    const key = prop.startsWith('--') ? prop : prop.toLowerCase().replace(/^-ms-/, 'ms-').replace(/^-(webkit|moz|o)-/, (_, v: string) => `${v[0]!.toUpperCase()}${v.slice(1)}-`).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    entries.push([key, value]);
  }
  return { entries, dropped };
}

const jsString = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
// A key written __proto__: (bare or quoted) sets an object literal's prototype (ECMAScript B.3.1);
// only a computed key ['__proto__'] makes it a property.
const jsKey = (k: string) => (k === '__proto__' ? `[${jsString(k)}]` : /^[A-Za-z_$][\w$]*$/.test(k) ? k : jsString(k));
const UNITLESS = /^-?\d+(\.\d+)?$/;

function styleObject(css: string, notes: string[]): string {
  const { entries, dropped } = styleEntries(css);
  notes.push(...dropped.map((d) => `style: dropped ${d}`));
  return `{ ${entries.map(([k, v]) => `${jsKey(k)}: ${UNITLESS.test(v) && !k.startsWith('--') ? v : jsString(v)}`).join(', ')} }`;
}

/** Text for JSX: braces and > escaped, entities kept (JSX reads them). */
const jsxText = (s: string) => s.replace(/[{}]/g, (c) => (c === '{' ? '&#123;' : '&#125;')).replace(/>/g, '&gt;');
const jsxAttr = (s: string) => (s.includes('"') ? `{${jsString(s.replace(/&quot;/g, '"').replace(/&amp;/g, '&'))}}` : `"${s}"`);

interface Options { svg: boolean; notes: string[] }

function attribute(el: El, name: string, value: string | null, { svg, notes }: Options): string | null {
  const lower = name.toLowerCase();
  if (/^on[a-z]+$/i.test(name)) {
    notes.push(`<${el.name}> ${name}: event handlers must be functions in JSX; the inline code was left out`);
    return null;
  }
  if (lower === 'style') return value === null || !value.trim() ? null : `style={${styleObject(value, notes)}}`;
  let key: string;
  if (lower.startsWith('data-') || lower.startsWith('aria-')) key = lower;
  else if (svg || name.includes(':')) key = SVG_RENAME[name] ?? (name.includes('-') || name.includes(':') ? camel(name) : name);
  else key = RENAME[lower] ?? lower;
  const form = ['input', 'textarea', 'select'].includes(el.name);
  if (form && key === 'value') key = 'defaultValue';
  if (form && key === 'checked') key = 'defaultChecked';
  if (el.name === 'option' && key === 'selected') {
    notes.push('<option selected>: React sets the chosen option with value or defaultValue on <select>; selected was kept as written');
  }
  if (value === null || (!svg && BOOLEAN_ATTRS.has(lower))) return key;
  if (['tabIndex', 'colSpan', 'rowSpan', 'maxLength', 'minLength', 'cellPadding', 'cellSpacing'].includes(key) && /^-?\d+$/.test(value)) return `${key}={${Number(value)}}`;
  return `${key}=${jsxAttr(value)}`;
}

export function toJsx(nodes: Node[], { svg, notes, indent, rootProps }: Options & { indent: number; rootProps: string }): string {
  const unit = ' '.repeat(indent);
  let first = true;
  const render = (node: Node, depth: number, inSvg: boolean, inPre = false): string[] => {
    const pad = unit.repeat(depth);
    if (node.type === 'comment') return node.text.trim() ? [`${pad}{/* ${node.text.trim().replace(/\*\//g, '* /')} */}`] : [];
    if (node.type === 'text' && inPre) {
      // JSX collapses line breaks and runs of spaces in text, so preformatted text that has them becomes a string.
      return [/\n|\s\s|^\s|\s$/.test(node.text) ? `{${jsString(decodeEntities(node.text))}}` : jsxText(node.text)];
    }
    if (node.type === 'text') {
      const text = node.text.replace(/\s+/g, ' ').trim();
      return text ? [`${pad}${jsxText(text)}`] : [];
    }
    const nowSvg = inSvg || node.name === 'svg';
    const attrs = node.attrs.map(([k, v]) => attribute(node, k, v, { svg: nowSvg, notes })).filter((a): a is string => a !== null);
    if (first && rootProps) attrs.push(rootProps);
    first = false;
    const open = `<${node.name}${attrs.length ? ` ${attrs.join(' ')}` : ''}`;
    if (RAW.has(node.key) && node.children.length) {
      const body = (node.children[0] as { text: string }).text;
      if (node.name === 'textarea') return [`${pad}${open} defaultValue={${jsString(body.replace(/^\n/, ''))}} />`];
      return [`${pad}${open}>{\`${body.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')}\`}</${node.name}>`];
    }
    if (inPre || PREFORMATTED.has(node.name)) {
      // Everything inside stays on one line, as written: added line breaks and indents would show.
      const children = node.children.map((n, i) => {
        // HTML drops one line break straight after <pre>.
        const text = i === 0 && !inPre && n.type === 'text' ? n.text.replace(/^\r?\n/, '') : n.type === 'text' ? n.text : '';
        if (n.type === 'text') return text ? render({ type: 'text', text }, 0, nowSvg, true).join('') : '';
        if (n.type === 'comment') return '';
        return render(n, 0, nowSvg, true).join('');
      }).join('');
      return [children ? `${pad}${open}>${children}</${node.name}>` : `${pad}${open} />`];
    }
    const kids = node.children.filter((k) => !(k.type === 'text' && !k.text.trim()) && !(k.type === 'comment' && !k.text.trim()));
    if (kids.length === 0) return [`${pad}${open} />`];
    const mixed = node.children.some((k) => k.type === 'text' && k.text.trim());
    if (mixed) {
      // Inline content stays on one line so the spaces between words and tags survive.
      const inline = (n: Node): string => {
        if (n.type === 'text') return jsxText(n.text.replace(/\s+/g, ' '));
        if (n.type === 'comment') return '';
        return render(n, 0, nowSvg).map((l) => l.trim()).join('');
      };
      // JSX keeps spaces that share a line with the tags, so none need {" "}.
      // A run of whitespace holding a line break at either end would vanish in JSX too, so drop it.
      const parts = node.children.map((n, i) => {
        if (n.type !== 'text') return inline(n);
        let text = n.text;
        if (i === 0 && /^\s*\n/.test(text)) text = text.trimStart();
        if (i === node.children.length - 1 && /\n\s*$/.test(text)) text = text.trimEnd();
        return inline({ type: 'text', text });
      });
      const body = parts.join('');
      return [`${pad}${open}>${body}</${node.name}>`];
    }
    return [`${pad}${open}>`, ...kids.flatMap((k) => render(k, depth + 1, nowSvg)), `${pad}</${node.name}>`];
  };
  const visible = nodes.filter((n) => !(n.type === 'text' && !n.text.trim()));
  const elements = visible.filter((n) => n.type === 'el');
  if (visible.length === 1 && elements.length === 1) return render(visible[0]!, 0, svg).join('\n');
  if (!visible.length) throw new ToolError('The input has no elements to convert');
  return ['<>', ...visible.flatMap((n) => render(n, 1, svg)), '</>'].join('\n');
}

const componentName = (name: string) => {
  const clean = name.trim().replace(/[^A-Za-z0-9]+(.)?/g, (_, c?: string) => (c ? c.toUpperCase() : '')).replace(/^./, (c) => c.toUpperCase());
  if (!/^[A-Z][A-Za-z0-9]*$/.test(clean)) throw new ToolError('The component name must start with a letter');
  return clean;
};

/**
 * Put <tr> rows written straight inside <table> into a <tbody>, as the HTML parser does when it
 * reads the page; React renders exactly what JSX says and warns about a <tr> in a <table>.
 */
function addTbody(nodes: Node[], notes: string[]): void {
  for (const node of nodes) {
    if (node.type !== 'el') continue;
    if (node.key === 'table') {
      const out: Node[] = [];
      let body: El | undefined;
      for (const child of node.children) {
        if (child.type === 'el' && child.key === 'tr') {
          if (!body) { body = { type: 'el', name: 'tbody', key: 'tbody', attrs: [], children: [] }; out.push(body); }
          body.children.push(child);
        } else if (body && (child.type !== 'el')) body.children.push(child);
        else { body = undefined; out.push(child); }
      }
      if (out.length !== node.children.length || out.some((c, i) => c !== node.children[i])) {
        node.children = out;
        notes.push('<table>: rows written straight inside the table were put in a <tbody>, as browsers do; React warns about a <tr> in a <table>');
      }
    }
    addTbody(node.children, notes);
  }
}

const wrapComponent = (jsx: string, name: string, params: string) =>
  `export function ${name}(${params}) {\n  return (\n${jsx.split('\n').map((l) => `    ${l}`).join('\n')}\n  );\n}`;

export const htmlToJsx: Engine = {
  id: 'html-to-jsx',
  params: {
    input: { type: 'text', description: 'The HTML to convert.', required: true },
    component: { type: 'string', description: 'Wrap the result in a function component with this name; empty gives the bare JSX.', default: '' },
  },
  run({ input, component }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    const notes: string[] = [];
    const nodes = parseFragment(input, false);
    addTbody(nodes, notes);
    let jsx = toJsx(nodes, { svg: false, notes, indent: 2, rootProps: '' });
    if (component.trim()) jsx = wrapComponent(jsx, componentName(component), '');
    return { text: jsx + (notes.length ? `\n\n// Notes:\n${[...new Set(notes)].map((n) => `// - ${n}`).join('\n')}` : ''), data: { notes: [...new Set(notes)] } };
  },
};

export const svgToJsx: Engine = {
  id: 'svg-to-jsx',
  params: {
    input: { type: 'text', description: 'The SVG markup.', required: true },
    component: { type: 'string', description: 'Name of the React component.', default: 'Icon' },
    typescript: { type: 'boolean', description: 'Type the props as SVGProps<SVGSVGElement>.', default: true },
    removeSize: { type: 'boolean', description: 'Drop width and height from the root <svg> so the icon scales with CSS (viewBox is kept).', default: false },
  },
  run({ input, component, typescript, removeSize }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    const nodes = parseFragment(input, true).filter((n) => n.type === 'el');
    const svgRoot = nodes.find((n): n is El => n.type === 'el' && n.name === 'svg');
    if (!svgRoot || nodes.length !== 1) throw new ToolError('The input must hold one <svg> element');
    if (removeSize) svgRoot.attrs = svgRoot.attrs.filter(([k]) => k !== 'width' && k !== 'height');
    // Editor leftovers that React would warn about.
    svgRoot.attrs = svgRoot.attrs.filter(([k]) => !/^(xmlns:(sodipodi|inkscape|sketch|dc|cc|rdf)|sodipodi:|inkscape:|sketch:)/.test(k));
    const strip = (el: El) => {
      el.children = el.children.filter((c) => !(c.type === 'el' && /^(sodipodi|inkscape|sketch|metadata)(:|$)/.test(c.name)) && c.type !== 'comment');
      el.attrs = el.attrs.filter(([k]) => !/^(sodipodi|inkscape|sketch):/.test(k));
      el.children.forEach((c) => { if (c.type === 'el') strip(c); });
    };
    strip(svgRoot);
    const notes: string[] = [];
    const name = componentName(component || 'Icon');
    const jsx = toJsx([svgRoot], { svg: true, notes, indent: 2, rootProps: '{...props}' });
    const head = typescript ? "import type { SVGProps } from 'react';\n\n" : '';
    const text = head + wrapComponent(jsx, name, typescript ? 'props: SVGProps<SVGSVGElement>' : 'props');
    return { text: text + (notes.length ? `\n\n// Notes:\n${[...new Set(notes)].map((n) => `// - ${n}`).join('\n')}` : '') };
  },
};

// ------------------------------------------------------------------ CSS to JS

export const cssToJs: Engine = {
  id: 'css-to-js',
  params: {
    input: { type: 'text', description: 'CSS declarations (color: red; ...) or whole rules (.card { ... }).', required: true },
    format: { type: 'enum', values: ['object', 'json'], default: 'object', description: 'object: a JavaScript object literal for React style props or CSS-in-JS. json: the same as JSON.' },
  },
  run({ input, format }) {
    const notes: string[] = [];
    // A style attribute copied out of HTML (style="..." or a whole tag): read the CSS inside it.
    const attribute = /^\s*(?:<[A-Za-z][^>]*?\s)?style\s*=\s*(?:"([^"]*)"|'([^']*)')[^<]*?(?:\/?>)?\s*$/i.exec(input)
      ?? /^\s*<[A-Za-z][^>]*?\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/i.exec(input);
    if (attribute) notes.push('read the CSS inside the style attribute');
    const source = attribute ? (attribute[1] ?? attribute[2]!).replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&') : input;
    const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
    if (!css.trim()) throw new ToolError('"input" is empty');
    const block = (text: string): Record<string, string | number> => {
      const { entries, dropped } = styleEntries(text);
      notes.push(...dropped.map((d) => `dropped ${d}`));
      return Object.fromEntries(entries.map(([k, v]) => [k, UNITLESS.test(v) && !k.startsWith('--') ? Number(v) : v]));
    };
    let value: Record<string, unknown>;
    if (!css.includes('{')) value = block(css);
    else {
      // Rules, possibly inside @media blocks.
      const nesting = depthGuard('The CSS');
      const parse = (text: string): Record<string, unknown> => {
        nesting.enter();
        const out: Record<string, unknown> = {};
        let i = 0;
        while (i < text.length) {
          const open = text.indexOf('{', i);
          if (open < 0) {
            if (text.slice(i).trim()) throw new ToolError(`Unexpected "${text.slice(i).trim().slice(0, 30)}" outside a rule`);
            break;
          }
          const selector = text.slice(i, open).trim().replace(/\s+/g, ' ');
          let depth = 1, j = open + 1;
          for (; j < text.length && depth; j++) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; }
          if (depth) throw new ToolError(`The rule "${selector}" is never closed with }`);
          const body = text.slice(open + 1, j - 1);
          if (!selector) throw new ToolError('A rule has no selector');
          const content = body.includes('{') ? parse(body) : block(body);
          setOwn(out, selector, Object.hasOwn(out, selector) ? { ...(out[selector] as object), ...content } : content);
          i = j;
        }
        nesting.leave();
        return out;
      };
      value = parse(css);
    }
    const js = (v: unknown, depth: number): string => {
      if (typeof v === 'number') return String(v);
      if (typeof v === 'string') return jsString(v);
      const entries = Object.entries(v as object);
      if (!entries.length) return '{}';
      const pad = '  '.repeat(depth + 1);
      return `{\n${entries.map(([k, x]) => `${pad}${jsKey(k)}: ${js(x, depth + 1)},`).join('\n')}\n${'  '.repeat(depth)}}`;
    };
    const text = format === 'json' ? JSON.stringify(value, null, 2) : js(value, 0);
    return { text: text + (notes.length && format !== 'json' ? `\n// ${[...new Set(notes)].join('; ')}` : ''), data: { notes: [...new Set(notes)] } };
  },
};
