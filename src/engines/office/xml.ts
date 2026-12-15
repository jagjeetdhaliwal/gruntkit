import { unzipSync } from 'fflate';
import { ToolError, type FileData } from '../../registry.ts';
import { binaryKind } from '../data/csv.ts';
import { oldOfficeRefusal, type OfficeKind } from '../files/cfb.ts';

// Reading Office Open XML packages: a zip of XML parts tied together by relationship files.
// The XML reader keeps only what the converters use: elements, attributes and text.

export interface XmlEl { name: string; attrs: Record<string, string>; children: (XmlEl | string)[] }

// Namespace prefixes are the file's own choice, so names are rewritten to one fixed prefix per namespace.
// Both the transitional (schemas.openxmlformats.org) and strict (purl.oclc.org) namespaces are recognised.
const NAMESPACES: readonly (readonly [RegExp, string])[] = [
  [/wordprocessingml\/(2006\/)?main$/, 'w'],
  [/spreadsheetml\/(2006\/)?main$/, 'x'],
  [/presentationml\/(2006\/)?main$/, 'p'],
  [/drawingml\/(2006\/)?main$/, 'a'],
  [/drawingml\/(2006\/)?wordprocessingDrawing$/, 'wp'],
  [/drawingml\/(2006\/)?picture$/, 'pic'],
  [/drawingml\/(2006\/)?chart$/, 'c'],
  [/officeDocument\/(2006\/)?relationships$/, 'r'],
  [/officeDocument\/(2006\/)?math$/, 'm'],
  [/package\/2006\/relationships$/, 'rel'],
  [/markup-compatibility\/2006$/, 'mc'],
  [/^urn:schemas-microsoft-com:vml$/, 'v'],
  // OpenDocument (.ods)
  [/^urn:oasis:names:tc:opendocument:xmlns:office:1\.0$/, 'office'],
  [/^urn:oasis:names:tc:opendocument:xmlns:table:1\.0$/, 'table'],
  [/^urn:oasis:names:tc:opendocument:xmlns:text:1\.0$/, 'text'],
  [/^urn:oasis:names:tc:opendocument:xmlns:style:1\.0$/, 'style'],
  [/^urn:oasis:names:tc:opendocument:xmlns:datastyle:1\.0$/, 'number'],
  [/^urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1\.0$/, 'fo'],
  // OpenDocument (odt, ods) and XPS
  [/^urn:oasis:names:tc:opendocument:xmlns:drawing:1\.0$/, 'draw'],
  [/^urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1\.0$/, 'svg'],
  [/^http:\/\/www\.w3\.org\/1999\/xlink$/, 'xlink'],
  [/^http:\/\/schemas\.microsoft\.com\/xps\/2005\/06$/, 'xps'],
  [/^http:\/\/schemas\.openxps\.org\/oxps\/v1\.0$/, 'xps'],
];

const prefixCache = new Map<string, string>();
function canonicalPrefix(uri: string): string {
  let prefix = prefixCache.get(uri);
  if (prefix === undefined) {
    prefix = NAMESPACES.find(([pattern]) => pattern.test(uri))?.[1] ?? '_';
    prefixCache.set(uri, prefix);
  }
  return prefix;
}

const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeXml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
    }
    return XML_ENTITIES[body] ?? whole;
  });
}

const ATTRIBUTE = /([^\s=\/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * Parse an XML part. Throws a plain Error when the markup is not well formed enough to read. Office's own parts are
 * read leniently; `strict` is for XML people give: a closing tag must name the element it closes, an entity must be
 * one of XML's five, and a DOCTYPE declaring entities is refused (never expanded, so no outside file is ever read).
 * Strict errors start with the line.
 */
export function parseXml(source: string, options: { strict?: boolean } = {}): XmlEl {
  const strict = !!options.strict;
  const lineAt = (at: number) => { let n = 1; for (let i = source.indexOf('\n'); i !== -1 && i < at; i = source.indexOf('\n', i + 1)) n++; return n; };
  const fail = (at: number, why: string): never => { throw new Error(`line ${lineAt(at)}: ${why}`); };
  const checkEntities = (text: string, at: number) => {
    if (!strict || !text.includes('&')) return;
    for (const m of text.matchAll(/&([A-Za-z_][\w.-]*);/g)) {
      if (!(m[1]! in XML_ENTITIES)) fail(at + m.index, `&${m[1]}; is not one of XML's own entities (&lt; &gt; &amp; &quot; &apos;)`);
    }
  };
  const root: XmlEl = { name: '#document', attrs: {}, children: [] };
  const stack: XmlEl[] = [root];
  // Raw names and start offsets of the open elements, for strict checks.
  const open: { name: string; at: number }[] = [];
  // One namespace scope per open element; an element without xmlns attributes shares its parent's.
  const scopes: Map<string, string>[] = [new Map([['xml', 'xml']])];
  let pos = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const length = source.length;
  while (pos < length) {
    const lt = source.indexOf('<', pos);
    const end = lt === -1 ? length : lt;
    if (end > pos) {
      const parent = stack[stack.length - 1]!;
      const raw = source.slice(pos, end);
      // Whitespace between elements is formatting; whitespace that is an element's whole content is text.
      const blank = raw.trim() === '';
      checkEntities(raw, pos);
      const between = blank && (parent.children.length > 0 || source[end + 1] !== '/');
      if (!between && stack.length > 1) parent.children.push(decodeXml(raw));
    }
    if (lt === -1) break;
    if (source.startsWith('<!--', lt)) {
      const close = source.indexOf('-->', lt + 4);
      if (close === -1) throw new Error('unterminated comment');
      pos = close + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const close = source.indexOf(']]>', lt + 9);
      if (close === -1) throw new Error('unterminated CDATA section');
      if (stack.length > 1) stack[stack.length - 1]!.children.push(source.slice(lt + 9, close));
      pos = close + 3;
      continue;
    }
    if (source.startsWith('<?', lt)) {
      const close = source.indexOf('?>', lt + 2);
      if (close === -1) throw new Error('unterminated processing instruction');
      pos = close + 2;
      continue;
    }
    if (source.startsWith('<!', lt)) {
      // A DOCTYPE, possibly with an internal subset; nothing in it is used.
      let depth = 0;
      let i = lt + 2;
      for (; i < length; i++) {
        const ch = source[i];
        if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (ch === '>' && depth <= 0) break;
      }
      if (strict) {
        const declared = [...source.slice(lt, i).matchAll(/<!ENTITY\s+(%\s+)?([^\s>]+)/g)].map((m) => `${m[1] ? '%' : '&'}${m[2]};`);
        if (declared.length) fail(lt, `the DOCTYPE declares ${declared.length === 1 ? 'the entity' : 'entities'} ${declared.slice(0, 5).join(' ')}, which this tool does not expand; replace ${declared.length === 1 ? 'it' : 'them'} with the text ${declared.length === 1 ? 'it stands' : 'they stand'} for, and remove the DOCTYPE`);
      }
      pos = i + 1;
      continue;
    }
    // A tag: find its end, skipping quoted attribute values.
    let gt = lt + 1;
    for (let quote = ''; gt < length; gt++) {
      const ch = source[gt]!;
      if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    if (gt >= length) throw new Error('unterminated tag');
    pos = gt + 1;
    if (source[lt + 1] === '/') {
      if (stack.length < 2) {
        if (strict) fail(lt, `the closing tag </${source.slice(lt + 2, gt).trim()}> has no element to close`);
        throw new Error('unexpected closing tag');
      }
      const opened = open.pop();
      const closing = source.slice(lt + 2, gt).trim();
      if (strict && opened && closing !== opened.name) fail(lt, `the closing tag </${closing}> does not match <${opened.name}>, opened on line ${lineAt(opened.at)}`);
      stack.pop();
      scopes.pop();
      continue;
    }
    const selfClosing = source[gt - 1] === '/';
    const inner = source.slice(lt + 1, selfClosing ? gt - 1 : gt);
    const nameEnd = inner.search(/\s/);
    const rawName = nameEnd === -1 ? inner : inner.slice(0, nameEnd);
    if (rawName === '') throw new Error('empty tag name');
    const rawAttrs: [string, string][] = [];
    let scope = scopes[scopes.length - 1]!;
    if (nameEnd !== -1) {
      ATTRIBUTE.lastIndex = nameEnd;
      let fresh = false;
      for (let match = ATTRIBUTE.exec(inner); match; match = ATTRIBUTE.exec(inner)) {
        const key = match[1]!;
        checkEntities(match[2] ?? match[3] ?? '', lt);
        const value = decodeXml(match[2] ?? match[3] ?? '');
        if (key === 'xmlns' || key.startsWith('xmlns:')) {
          if (!fresh) { scope = new Map(scope); fresh = true; }
          scope.set(key === 'xmlns' ? '' : key.slice(6), canonicalPrefix(value));
        } else {
          rawAttrs.push([key, value]);
        }
      }
    }
    const qualify = (raw: string, isAttribute: boolean): string => {
      const colon = raw.indexOf(':');
      if (colon === -1) {
        // Unprefixed attributes have no namespace; unprefixed elements take the default one.
        const fallback = isAttribute ? undefined : scope.get('');
        return fallback ? `${fallback}:${raw}` : raw;
      }
      return `${scope.get(raw.slice(0, colon)) ?? '_'}:${raw.slice(colon + 1)}`;
    };
    const attrs: Record<string, string> = {};
    for (const [key, value] of rawAttrs) attrs[qualify(key, true)] = value;
    const element: XmlEl = { name: qualify(rawName, false), attrs, children: [] };
    stack[stack.length - 1]!.children.push(element);
    if (!selfClosing) {
      if (stack.length > 2000) throw new Error('elements nested too deeply');
      stack.push(element);
      scopes.push(scope);
      open.push({ name: rawName, at: lt });
    }
  }
  if (stack.length !== 1) {
    const last = open.at(-1);
    if (strict && last) fail(last.at, `<${last.name}> is never closed`);
    throw new Error('unclosed element');
  }
  const top = root.children.find((node): node is XmlEl => typeof node !== 'string');
  if (!top) throw new Error('no root element');
  return top;
}

export const isEl = (node: XmlEl | string): node is XmlEl => typeof node !== 'string';

export const elements = (parent: XmlEl | undefined, name?: string): XmlEl[] =>
  parent ? parent.children.filter((node): node is XmlEl => isEl(node) && (name === undefined || node.name === name)) : [];

export function child(parent: XmlEl | undefined, name: string): XmlEl | undefined {
  if (!parent) return undefined;
  for (const node of parent.children) if (isEl(node) && node.name === name) return node;
  return undefined;
}

/** Follow a path of child names. */
export function descend(parent: XmlEl | undefined, ...names: string[]): XmlEl | undefined {
  let current = parent;
  for (const name of names) current = child(current, name);
  return current;
}

/** The first element with this name anywhere below `parent`, in document order. */
export function find(parent: XmlEl | undefined, name: string): XmlEl | undefined {
  if (!parent) return undefined;
  for (const node of parent.children) {
    if (!isEl(node)) continue;
    if (node.name === name) return node;
    const deeper = find(node, name);
    if (deeper) return deeper;
  }
  return undefined;
}

/** The text directly inside an element. */
export const textOf = (element: XmlEl | undefined): string =>
  element ? element.children.filter((node): node is string => !isEl(node)).join('') : '';

/** An on/off property such as <w:b/>: present means on unless its value says otherwise. */
export function toggle(element: XmlEl | undefined, attribute: string): boolean | undefined {
  if (!element) return undefined;
  const value = element.attrs[attribute];
  return !(value === '0' || value === 'false' || value === 'off' || value === 'none');
}

// ---------------------------------------------------------------------------
// Packages

export interface Relationship { id: string; type: string; target: string; external: boolean }

const MAX_UNPACKED = 512 * 1024 * 1024;

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

function resolvePath(base: string, target: string): string {
  const parts = target.startsWith('/') ? [] : dirOf(base).split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/** What a person calls each kind of package, for refusals. */
const KINDS: Record<string, string> = {
  '.docx': 'a Word document (.docx)', '.xlsx': 'an Excel workbook (.xlsx)', '.pptx': 'a PowerPoint presentation (.pptx)', '.xps': 'an XPS document (.xps)',
  '.odt': 'an OpenDocument text file (.odt)', '.ods': 'an OpenDocument spreadsheet (.ods)',
};

/** The packages whose older form is a compound file (.doc, .xls, .ppt): the refusal for one says how to save it anew. */
const OLDER: Record<string, OfficeKind> = { '.docx': 'word', '.xlsx': 'excel', '.pptx': 'powerpoint' };

export class OfficePackage {
  readonly name: string;
  private readonly files: Record<string, Uint8Array>;
  private readonly lower = new Map<string, string>();
  private readonly parsed = new Map<string, XmlEl>();

  constructor(file: FileData, extension: string) {
    this.name = file.name;
    const bytes = file.bytes;
    const kind = KINDS[extension] ?? `a ${extension} file`;
    if (bytes.length === 0) throw new ToolError(`${file.name} is empty (0 bytes)`);
    const older = oldOfficeRefusal(file, { kinds: OLDER[extension] ? [OLDER[extension]] : [], wanted: kind });
    if (older) throw new ToolError(older);
    // Office files are zip packages; anything else is another kind of file, or a damaged one.
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      const looks = binaryKind(bytes);
      throw new ToolError(`${file.name} is not ${kind}: ${looks ? `it looks like ${looks}` : 'it holds plain text'}${looks === 'binary data, not text' ? ' (the file may be damaged)' : ''}`);
    }
    let total = 0;
    try {
      this.files = unzipSync(bytes, {
        filter: (entry) => {
          total += entry.originalSize;
          if (total > MAX_UNPACKED) throw new ToolError(`${file.name} unpacks to more than 512 MB, which is too large to convert`);
          return !entry.name.endsWith('/');
        },
      });
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw new ToolError(`${file.name} is damaged or incomplete, so it cannot be opened as ${kind}`);
    }
    for (const name of Object.keys(this.files)) this.lower.set(name.replace(/^\/+/, '').toLowerCase(), name);
  }

  private key(path: string): string | undefined {
    const clean = path.replace(/^\/+/, '');
    return clean in this.files ? clean : this.lower.get(clean.toLowerCase());
  }

  has(path: string): boolean { return this.key(path) !== undefined; }

  bytes(path: string): Uint8Array | undefined {
    const key = this.key(path);
    return key === undefined ? undefined : this.files[key];
  }

  /** A parsed XML part, or undefined when the package has no such part. */
  xml(path: string): XmlEl | undefined {
    const key = this.key(path);
    if (key === undefined) return undefined;
    let root = this.parsed.get(key);
    if (!root) {
      try {
        root = parseXml(new TextDecoder('utf-8').decode(this.files[key]!));
      } catch (error) {
        throw new ToolError(`${this.name} cannot be read: the part ${key} is not well-formed XML (${(error as Error).message})`);
      }
      this.parsed.set(key, root);
    }
    return root;
  }

  /** The relationships of a part ('' for the package itself), keyed by id, with targets as package paths. */
  rels(part: string): Map<string, Relationship> {
    const path = part === '' ? '_rels/.rels' : `${dirOf(part)}_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`;
    const result = new Map<string, Relationship>();
    for (const rel of elements(this.xml(path), 'rel:Relationship')) {
      const external = rel.attrs.TargetMode === 'External';
      const target = rel.attrs.Target ?? '';
      result.set(rel.attrs.Id ?? '', { id: rel.attrs.Id ?? '', type: rel.attrs.Type ?? '', target: external ? target : resolvePath(part, target), external });
    }
    return result;
  }

  /** The main part, found through the package relationships, falling back to the usual path. */
  main(usual: string, rootName: string, extension: string): { path: string; root: XmlEl } {
    let path = usual;
    for (const rel of this.rels('').values()) if (/\/officeDocument$/.test(rel.type) && !rel.external) path = rel.target;
    const root = this.xml(path);
    if (!root || root.name !== rootName) {
      throw new ToolError(`${this.name} is not a ${extension} file that can be read: it has no ${usual.replace(/^.*\//, '')} part; check that the file is not another kind of document renamed to ${extension}`);
    }
    return { path, root };
  }
}

/** The target of the first relationship whose type ends with `suffix`. */
export function relOfType(rels: Map<string, Relationship>, suffix: string): Relationship | undefined {
  for (const rel of rels.values()) if (rel.type.endsWith(`/${suffix}`)) return rel;
  return undefined;
}

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff',
  svg: 'image/svg+xml', emf: 'image/emf', wmf: 'image/wmf',
};

/** A media part as a file, or undefined when the package does not hold it. */
export function mediaFile(pkg: OfficePackage, path: string): FileData | undefined {
  const bytes = pkg.bytes(path);
  if (!bytes) return undefined;
  const name = path.slice(path.lastIndexOf('/') + 1);
  return { name, type: IMAGE_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream', bytes };
}
