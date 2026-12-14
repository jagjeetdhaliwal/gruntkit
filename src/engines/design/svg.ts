import { ToolError, type Engine } from '../../registry.ts';
import { round } from './util.ts';

interface Attr { name: string; raw: string; value: string }

type Token =
  | { type: 'comment' | 'cdata' | 'pi' | 'doctype' | 'text'; raw: string }
  | { type: 'open'; raw: string; name: string; attrs: Attr[]; selfClosing: boolean }
  | { type: 'close'; raw: string; name: string };

const decodeEntities = (text: string) =>
  text.replace(/&(lt|gt|amp|quot|apos);/g, (_, name: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" })[name]!);

/** Split SVG/XML source into markup tokens without changing any of it. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const fail = (what: string, at: number): never => {
    const line = source.slice(0, at).split('\n').length;
    throw new ToolError(`Malformed SVG: ${what} at line ${line}`);
  };
  const until = (end: string, from: number, what: string): number => {
    const at = source.indexOf(end, from);
    return at === -1 ? fail(`unterminated ${what}`, from) : at + end.length;
  };
  let i = 0;
  while (i < source.length) {
    if (source[i] !== '<') {
      const next = source.indexOf('<', i);
      const end = next === -1 ? source.length : next;
      tokens.push({ type: 'text', raw: source.slice(i, end) });
      i = end;
    } else if (source.startsWith('<!--', i)) {
      const end = until('-->', i + 4, 'comment');
      tokens.push({ type: 'comment', raw: source.slice(i, end) });
      i = end;
    } else if (source.startsWith('<![CDATA[', i)) {
      const end = until(']]>', i + 9, 'CDATA section');
      tokens.push({ type: 'cdata', raw: source.slice(i, end) });
      i = end;
    } else if (source.startsWith('<?', i)) {
      const end = until('?>', i + 2, 'processing instruction');
      tokens.push({ type: 'pi', raw: source.slice(i, end) });
      i = end;
    } else if (source.startsWith('<!', i)) {
      // DOCTYPE, possibly with an internal subset in [ ] and quoted strings.
      let j = i + 2;
      let depth = 0;
      let quote = '';
      for (; j < source.length; j++) {
        const ch = source[j]!;
        if (quote) { if (ch === quote) quote = ''; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (ch === '>' && depth <= 0) break;
      }
      if (j >= source.length) fail('unterminated declaration', i);
      tokens.push({ type: 'doctype', raw: source.slice(i, j + 1) });
      i = j + 1;
    } else if (source[i + 1] === '/') {
      const end = until('>', i + 2, 'closing tag');
      const name = source.slice(i + 2, end - 1).trim();
      if (!/^[^\s<>/="']+$/.test(name)) fail('bad closing tag', i);
      tokens.push({ type: 'close', raw: source.slice(i, end), name });
      i = end;
    } else {
      let j = i + 1;
      let quote = '';
      for (; j < source.length; j++) {
        const ch = source[j]!;
        if (quote) { if (ch === quote) quote = ''; }
        else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
        else if (ch === '<') fail('"<" inside a tag', j);
      }
      if (j >= source.length) fail('unterminated tag', i);
      const raw = source.slice(i, j + 1);
      const selfClosing = raw.endsWith('/>');
      const inner = raw.slice(1, selfClosing ? -2 : -1);
      const name = /^[^\s<>/="']+/.exec(inner)?.[0] ?? fail('tag without a name', i);
      const attrs: Attr[] = [];
      const rest = inner.slice(name.length).replace(/\s*([^\s=<>/"']+)\s*=\s*("[^"]*"|'[^']*')/g, (_, attr: string, quoted: string) => {
        attrs.push({ name: attr, raw: quoted, value: decodeEntities(quoted.slice(1, -1)) });
        return '';
      });
      if (rest.trim() !== '') fail(`cannot read the attributes of <${name}>`, i);
      tokens.push({ type: 'open', raw, name, attrs, selfClosing });
      i = j + 1;
    }
  }
  return tokens;
}

function requireSvg(tokens: Token[]): Extract<Token, { type: 'open' }> {
  const root = tokens.find((token) => token.type === 'open');
  if (!root || root.type !== 'open' || root.name.replace(/^.*:/, '') !== 'svg') throw new ToolError('Input is not an SVG document: the first element must be <svg>');
  return root;
}

// Namespaces that only editors read: their elements and attributes never affect rendering.
const EDITOR_NAMESPACES = [
  'http://www.inkscape.org/namespaces/inkscape',
  'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
  'http://ns.adobe.com/',
  'http://www.bohemiancoding.com/sketch/ns',
  'http://www.figma.com/figma/ns',
  'http://www.serif.com/',
  'http://www.corel.com/coreldraw/',
];
// Vocabularies used inside <metadata>; their declarations are dropped only when nothing uses the prefix any more.
const METADATA_NAMESPACES = [
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  'http://creativecommons.org/ns#',
  'http://web.resource.org/cc/',
  'http://purl.org/dc/elements/1.1/',
];
// Elements whose character data is significant, whitespace included.
const KEEP_TEXT = new Set(['text', 'tspan', 'textPath', 'tref', 'title', 'desc', 'style', 'script', 'foreignObject', 'a']);

const prefixOf = (name: string) => (name.includes(':') ? name.slice(0, name.indexOf(':')) : '');
const bytes = (text: string) => new TextEncoder().encode(text).length;

export const svgOptimize: Engine = {
  id: 'svg-optimize',
  params: {
    input: { type: 'text', description: 'SVG source.', required: true },
  },
  run({ input }) {
    const tokens = tokenize(input);
    requireSvg(tokens);
    const editorPrefixes = new Set<string>();
    const optionalPrefixes = new Set<string>();
    for (const token of tokens) {
      if (token.type !== 'open') continue;
      for (const attr of token.attrs) {
        if (!attr.name.startsWith('xmlns:')) continue;
        if (EDITOR_NAMESPACES.some((uri) => attr.value.startsWith(uri))) editorPrefixes.add(attr.name.slice(6));
        else if (METADATA_NAMESPACES.includes(attr.value)) optionalPrefixes.add(attr.name.slice(6));
      }
    }

    const removed = { comments: 0, metadataElements: 0, editorElements: 0, editorAttributes: 0, namespaceDeclarations: 0, declarations: 0, whitespaceRuns: 0 };
    const kept: Token[] = [];
    const stack: Array<{ name: string; keepText: boolean }> = [];
    let skipUntil = -1; // stack depth at which a removed subtree ends
    for (const token of tokens) {
      const skipping = skipUntil !== -1;
      const keepText = stack.at(-1)?.keepText ?? false;
      if (token.type === 'open') {
        const local = token.name;
        const drop = !skipping && (local === 'metadata' || editorPrefixes.has(prefixOf(local)));
        if (drop) {
          if (local === 'metadata') removed.metadataElements++; else removed.editorElements++;
          if (!token.selfClosing) skipUntil = stack.length;
        }
        if (!token.selfClosing) {
          const preserve = token.attrs.find((attr) => attr.name === 'xml:space')?.value;
          stack.push({ name: token.name, keepText: preserve === 'preserve' || (preserve !== 'default' && keepText) || KEEP_TEXT.has(local) });
        }
        if (!skipping && !drop) kept.push(token);
      } else if (token.type === 'close') {
        const open = stack.pop();
        if (!open || open.name !== token.name) throw new ToolError(`Malformed SVG: </${token.name}> does not match ${open ? `<${open.name}>` : 'any open element'}`);
        if (skipping) { if (stack.length === skipUntil) skipUntil = -1; }
        else kept.push(token);
      } else if (skipping) {
        continue;
      } else if (token.type === 'comment') {
        const parent = stack.at(-1)?.name;
        if (parent === 'style' || parent === 'script') kept.push(token); else removed.comments++;
      } else if (token.type === 'pi') {
        if (/^<\?xml\s/i.test(token.raw)) removed.declarations++; else kept.push(token);
      } else if (token.type === 'doctype') {
        // An internal subset may define entities the document uses, so it has to stay.
        if (token.raw.includes('[')) kept.push(token); else removed.declarations++;
      } else if (token.type === 'text') {
        if (keepText || token.raw.trim() !== '') kept.push(token); else removed.whitespaceRuns++;
      } else {
        kept.push(token);
      }
    }
    if (stack.length > 0) throw new ToolError(`Malformed SVG: <${stack.at(-1)!.name}> is never closed`);

    const isEditorAttr = (attr: Attr) => editorPrefixes.has(prefixOf(attr.name)) || (attr.name.startsWith('xmlns:') && editorPrefixes.has(attr.name.slice(6)));
    const usedPrefixes = new Set<string>();
    for (const token of kept) {
      if (token.type === 'close') continue;
      if (token.type !== 'open') {
        // Leave a declaration alone if its prefix shows up anywhere in kept text or CDATA.
        for (const prefix of optionalPrefixes) if (token.raw.includes(`${prefix}:`)) usedPrefixes.add(prefix);
        continue;
      }
      usedPrefixes.add(prefixOf(token.name));
      for (const attr of token.attrs) {
        if (isEditorAttr(attr)) continue;
        if (!attr.name.startsWith('xmlns:')) usedPrefixes.add(prefixOf(attr.name));
        for (const prefix of optionalPrefixes) if (attr.value.includes(`${prefix}:`)) usedPrefixes.add(prefix);
      }
    }

    const output = kept.map((token) => {
      if (token.type === 'close') return `</${token.name}>`;
      if (token.type !== 'open') return token.raw;
      const attrs = token.attrs.filter((attr) => {
        if (attr.name.startsWith('xmlns:')) {
          const prefix = attr.name.slice(6);
          const unused = editorPrefixes.has(prefix) || (optionalPrefixes.has(prefix) && !usedPrefixes.has(prefix));
          if (unused) removed.namespaceDeclarations++;
          return !unused;
        }
        if (isEditorAttr(attr)) { removed.editorAttributes++; return false; }
        return true;
      });
      return `<${token.name}${attrs.map((attr) => ` ${attr.name}=${attr.raw}`).join('')}${token.selfClosing ? '/>' : '>'}`;
    }).join('').trim();

    const originalBytes = bytes(input);
    const optimizedBytes = bytes(output);
    const saved = originalBytes - optimizedBytes;
    const percent = originalBytes === 0 ? 0 : round((saved / originalBytes) * 100, 1);
    const size = (n: number) => `${n.toLocaleString('en')} byte${n === 1 ? '' : 's'}`;
    return {
      text: output,
      note: saved > 0 ? `Saved ${size(saved)} (${percent}%): ${size(originalBytes)} down to ${size(optimizedBytes)}.` : `Nothing to remove: the SVG stays at ${size(originalBytes)}.`,
      data: {
        originalBytes,
        optimizedBytes,
        savedBytes: saved,
        savedPercent: percent,
        removed,
      },
    };
  },
};

const PAINT_ATTRS = ['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'color'];

/** An attribute value with numeric character references decoded too (&#106; and &#x6A; are "j"). */
const decodeAll = (text: string) => decodeEntities(text).replace(/&#(x[0-9a-f]+|\d+);?/gi, (whole, code: string) => {
  const point = code[0] === 'x' || code[0] === 'X' ? parseInt(code.slice(1), 16) : Number(code);
  return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
});

/**
 * Whether a link runs script when followed: a javascript: (or vbscript:) URL, in any case. Browsers
 * drop tabs and line breaks anywhere in a URL and spaces and control characters around it, so
 * "&#x20;java&#9;script:" counts too.
 */
const isScriptUrl = (value: string) => /^(java|vb)script:/i.test(decodeAll(value).replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, ''));

/**
 * SVG markup (a whole document or a fragment) without what could run script once it is pasted into a
 * page: <script> elements and their content, on* event-handler attributes, and attributes whose value
 * (or a ;-separated part of it, as in <animate values>) is a javascript: or vbscript: URL. Everything
 * else is kept byte for byte.
 */
export function stripSvgScripts(markup: string): { markup: string; removed: number } {
  const tokens = tokenize(markup);
  let removed = 0;
  let skipping = 0;
  let out = '';
  for (const token of tokens) {
    const local = token.type === 'open' || token.type === 'close' ? token.name.replace(/^.*:/, '').toLowerCase() : '';
    if (skipping) {
      if (token.type === 'open' && local === 'script' && !token.selfClosing) skipping++;
      else if (token.type === 'close' && local === 'script') skipping--;
      continue;
    }
    if (local === 'script') {
      removed++;
      if (token.type === 'open' && !token.selfClosing) skipping = 1;
      continue;
    }
    if (token.type === 'open') {
      const bad = token.attrs.filter((a) => /^on/i.test(a.name.replace(/^.*:/, '')) || a.value.split(';').some(isScriptUrl));
      if (bad.length) {
        removed += bad.length;
        const kept = token.attrs.filter((a) => !bad.includes(a)).map((a) => ` ${a.name}=${a.raw}`).join('');
        out += `<${token.name}${kept}${token.selfClosing ? '/>' : '>'}`;
        continue;
      }
    }
    out += token.raw;
  }
  return { markup: out, removed };
}

/** The url(...) and @import targets in CSS text. */
function cssUrls(css: string): string[] {
  const urls: string[] = [];
  for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*?))\s*\)/gi)) urls.push((match[1] ?? match[2] ?? match[3] ?? '').trim());
  for (const match of css.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) urls.push((match[1] ?? match[2] ?? '').trim());
  return urls;
}

/**
 * A reference to something outside the file: a URL, or a relative or file: path, which shows as a
 * broken image when the SVG is opened on its own. #fragments, data: URIs and javascript: are not.
 */
const isExternal = (url: string) => url !== '' && !/^(#|data:|javascript:)/i.test(url);

/** The first place the elements do not nest properly, as a sentence, or null when they do. */
function nestingProblem(tokens: Token[], source: string): string | null {
  const lineAt = (offset: number) => source.slice(0, offset).split('\n').length;
  const open: Array<{ name: string; at: number }> = [];
  let at = 0;
  for (const token of tokens) {
    if (token.type === 'open' && !token.selfClosing) open.push({ name: token.name, at });
    if (token.type === 'close') {
      const top = open.pop();
      if (!top) return `</${token.name}> at line ${lineAt(at)} closes nothing`;
      if (top.name !== token.name) return `<${top.name}> (line ${lineAt(top.at)}) is not closed before </${token.name}> at line ${lineAt(at)}`;
    }
    at += token.raw.length;
  }
  const last = open.pop();
  return last ? `<${last.name}> (line ${lineAt(last.at)}) is never closed` : null;
}

export const svgInspect: Engine = {
  id: 'svg-inspect',
  params: {
    input: { type: 'text', description: 'SVG source.', required: true },
  },
  run({ input }) {
    const tokens = tokenize(input);
    const root = requireSvg(tokens);
    const rootAttr = (name: string) => root.attrs.find((attr) => attr.name === name)?.value ?? null;
    const elements: Record<string, number> = {};
    const colors = new Set<string>();
    const ids: string[] = [];
    const externalReferences = new Set<string>();
    const fonts = new Set<string>();
    let embeddedImages = 0;
    let comments = 0;
    let depth = 0;
    let maxDepth = 0;
    let pathDataBytes = 0;
    let hasScriptUrl = false;
    const paint = (value: string) => {
      const v = value.trim().replace(/\s*!important$/i, '');
      if (v !== '' && !/^(none|inherit|currentcolor|transparent)$/i.test(v) && !v.startsWith('url(')) colors.add(v.toLowerCase());
    };
    /** Declarations ("fill: red; font-family: Arial") from a style attribute or a CSS rule. */
    const declarations = (css: string) => {
      for (const declaration of css.split(';')) {
        const [property, ...value] = declaration.split(':');
        const name = property!.trim().toLowerCase();
        if (PAINT_ATTRS.includes(name)) paint(value.join(':'));
        if (name === 'font-family' && value.length) fonts.add(value.join(':').trim().replace(/\s*!important$/i, ''));
      }
    };
    const cssReferences = (css: string) => {
      for (const url of cssUrls(css)) if (isExternal(url)) externalReferences.add(url);
    };
    // The text of a <style> element, read as CSS when the element closes.
    let styleText: string | null = null;
    for (const token of tokens) {
      if (token.type === 'comment') comments++;
      if (styleText !== null && (token.type === 'text' || token.type === 'cdata')) {
        styleText += token.type === 'cdata' ? token.raw.slice(9, -3) : decodeEntities(token.raw);
      }
      if (token.type === 'close' && styleText !== null && token.name.replace(/^.*:/, '') === 'style') {
        const css = styleText.replace(/\/\*[\s\S]*?\*\//g, '');
        for (const block of css.matchAll(/\{([^{}]*)\}/g)) declarations(block[1]!);
        cssReferences(css);
        styleText = null;
      }
      if (token.type === 'close') depth--;
      if (token.type !== 'open') continue;
      if (token.name.replace(/^.*:/, '') === 'style' && !token.selfClosing) styleText = '';
      elements[token.name] = (elements[token.name] ?? 0) + 1;
      maxDepth = Math.max(maxDepth, depth + 1);
      if (!token.selfClosing) depth++;
      for (const attr of token.attrs) {
        if (attr.name === 'id') ids.push(attr.value);
        if (attr.name === 'd') pathDataBytes += bytes(attr.value);
        if (attr.name === 'font-family') fonts.add(attr.value.trim());
        if (PAINT_ATTRS.includes(attr.name)) paint(attr.value);
        if (attr.name === 'style') {
          declarations(attr.value);
          cssReferences(attr.value);
        }
        if (attr.name === 'href' || attr.name.endsWith(':href')) {
          if (/^data:image\//i.test(attr.value.trim())) embeddedImages++;
          else if (isExternal(attr.value.trim())) externalReferences.add(attr.value.trim());
          if (isScriptUrl(attr.value)) hasScriptUrl = true;
        }
      }
    }
    const problem = nestingProblem(tokens, input);
    const viewBoxText = rootAttr('viewBox');
    const numbers = viewBoxText?.trim().split(/[\s,]+/).map(Number) ?? [];
    const viewBox = numbers.length === 4 && numbers.every(Number.isFinite)
      ? { minX: numbers[0]!, minY: numbers[1]!, width: numbers[2]!, height: numbers[3]! } : null;
    const data = {
      width: rootAttr('width'),
      height: rootAttr('height'),
      viewBox,
      aspectRatio: viewBox && viewBox.height !== 0 ? round(viewBox.width / viewBox.height, 4) : null,
      bytes: bytes(input),
      elementCount: Object.values(elements).reduce((sum, count) => sum + count, 0),
      elements: Object.fromEntries(Object.entries(elements).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))),
      maxDepth,
      pathDataBytes,
      colors: [...colors].sort(),
      fonts: [...fonts].sort(),
      ids,
      comments,
      hasScript: 'script' in elements || hasScriptUrl || tokens.some((token) => token.type === 'open' && token.attrs.some((attr) => /^on[a-z]+$/i.test(attr.name))),
      hasStyleElement: 'style' in elements,
      hasMetadata: 'metadata' in elements,
      embeddedImages,
      externalReferences: [...externalReferences].sort(),
      wellFormed: problem === null,
    };
    const text = [
      `width: ${data.width ?? '(not set)'}`,
      `height: ${data.height ?? '(not set)'}`,
      `viewBox: ${viewBoxText ?? '(not set)'}`,
      `size: ${data.bytes} bytes`,
      `elements: ${data.elementCount} (${Object.entries(data.elements).map(([name, count]) => `${name} ${count}`).join(', ')})`,
      `max nesting depth: ${maxDepth}`,
      `path data: ${pathDataBytes} bytes`,
      `colours: ${data.colors.join(', ') || '(none set)'}`,
      `fonts: ${data.fonts.join(', ') || '(none set)'}`,
      `ids: ${ids.length}`,
      `comments: ${comments}`,
      `scripts or event handlers: ${data.hasScript ? 'yes' : 'no'}`,
      `embedded raster images: ${embeddedImages}`,
      `external references: ${data.externalReferences.join(', ') || 'none'}`,
    ];
    // Browsers refuse to show an .svg file that is not well-formed XML.
    if (problem) text.unshift(`Warning: not well-formed XML, so browsers will not open this as an .svg file: ${problem}.`, '');
    return { text: text.join('\n'), data };
  },
};
