import { ToolError, type Engine } from '../../registry.ts';
import { isObject, parseJson } from '../data/json-tools.ts';
import { parseYaml } from '../data/yaml.ts';

// TypeScript declarations from a JSON Schema. Each $defs (or definitions)
// entry becomes a named type, the root becomes an interface named by its title
// or the rootName given, and every $ref to a definition uses its name.

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
export const pascalName = (text: string) => {
  const name = text.replace(/[^A-Za-z0-9]+(.)?/g, (_, c?: string) => (c ? c.toUpperCase() : '')).replace(/^./, (c) => c.toUpperCase());
  return /^[0-9]/.test(name) ? `T${name}` : name || 'Type';
};
const propKey = (key: string) => (IDENT.test(key) ? key : JSON.stringify(key));
const literal = (v: unknown) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : 'unknown');

/** The index of the } that closes the { at the start of `t`, skipping string literals. */
function closingBrace(t: string): number {
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === '"') { for (i++; i < t.length && t[i] !== '"'; i++) if (t[i] === '\\') i++; continue; }
    if (c === '/' && t[i + 1] === '*') { const end = t.indexOf('*/', i + 2); i = end < 0 ? t.length : end + 1; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

function readDoc(text: string): unknown {
  const t = text.trim();
  if (!t) throw new ToolError('"schema" is empty');
  return /^[[{]/.test(t) ? parseJson(text, 'schema JSON') : parseYaml(text);
}

export function schemaToTs(root: Record<string, unknown>, rootName: string): string {
  const defs = { ...(isObject(root.definitions) ? root.definitions : {}), ...(isObject(root.$defs) ? root.$defs : {}) } as Record<string, unknown>;
  const names = new Map<string, string>();
  const used = new Set<string>();
  const reserve = (wanted: string) => {
    let name = pascalName(wanted);
    for (let n = 2; used.has(name); n++) name = `${pascalName(wanted)}${n}`;
    used.add(name);
    return name;
  };
  const rootType = reserve(rootName || (typeof root.title === 'string' ? root.title : 'Root'));
  for (const key of Object.keys(defs)) {
    const name = reserve(key);
    names.set(`#/$defs/${key}`, name);
    names.set(`#/definitions/${key}`, name);
  }
  names.set('#', rootType);
  const out: string[] = [];
  const doc = (schema: Record<string, unknown>, pad: string) => {
    const text = [schema.description, schema.title].find((x) => typeof x === 'string') as string | undefined;
    const notes: string[] = [];
    if (text) notes.push(text);
    if (typeof schema.format === 'string') notes.push(`@format ${schema.format}`);
    if (schema.default !== undefined) notes.push(`@default ${JSON.stringify(schema.default)}`);
    if (schema.deprecated === true) notes.push('@deprecated');
    if (!notes.length) return '';
    const body = notes.join('\n').replace(/\*\//g, '*\\/').split('\n');
    return body.length === 1 ? `${pad}/** ${body[0]} */\n` : `${pad}/**\n${body.map((l) => `${pad} * ${l}`).join('\n')}\n${pad} */\n`;
  };

  // anyOf, oneOf and allOf members are laid out at their parent's depth, so the nesting is counted apart.
  let nesting = 0;
  const type = (s: unknown, depth: number): string => {
    if (s === true || s === undefined) return 'unknown';
    if (s === false) return 'never';
    if (!isObject(s)) throw new ToolError('Every schema in the document must be an object or a boolean');
    if (depth > 50 || nesting > 200) throw new ToolError('The schema nests too deeply');
    nesting++;
    try { return typeOf(s, depth); } finally { nesting--; }
  };
  const typeOf = (s: Record<string, unknown>, depth: number): string => {
    if (typeof s.$ref === 'string') {
      const name = names.get(s.$ref.replace(/^[^#]*(?=#)/, ''));
      if (!name) throw new ToolError(`$ref "${s.$ref}" is not "#" or a $defs entry in this schema`);
      return name;
    }
    if ('const' in s) return literal(s.const);
    if (Array.isArray(s.enum)) return s.enum.map(literal).join(' | ') || 'never';
    const parts: string[] = [];
    for (const key of ['anyOf', 'oneOf'] as const) {
      if (Array.isArray(s[key])) parts.push(`(${(s[key] as unknown[]).map((x) => type(x, depth)).join(' | ')})`);
    }
    if (Array.isArray(s.allOf)) parts.push((s.allOf as unknown[]).map((x) => type(x, depth)).join(' & '));
    const types = s.type === undefined ? [] : Array.isArray(s.type) ? (s.type as string[]) : [s.type as string];
    const shaped = types.length > 0 || isObject(s.properties) || s.items !== undefined || s.prefixItems !== undefined;
    if (shaped) {
      const kinds = types.length ? types : isObject(s.properties) ? ['object'] : ['array'];
      const each = kinds.map((k) => {
        switch (k) {
          case 'string': return 'string';
          case 'integer': case 'number': return 'number';
          case 'boolean': return 'boolean';
          case 'null': return 'null';
          case 'array': {
            if (Array.isArray(s.prefixItems) || Array.isArray(s.items)) {
              const tuple = ((s.prefixItems ?? s.items) as unknown[]).map((x) => type(x, depth + 1));
              const rest = Array.isArray(s.items) ? s.additionalItems : s.items;
              return `[${tuple.join(', ')}${rest === false ? '' : `, ...${wrap(type(rest, depth + 1))}[]`}]`;
            }
            return `${wrap(type(s.items, depth + 1))}[]`;
          }
          case 'object': return objectType(s, depth);
          default: throw new ToolError(`"${k}" is not a JSON Schema type`);
        }
      });
      // type: object with nothing of its own adds nothing to what anyOf, oneOf or allOf describe.
      if (!(parts.length && each.length === 1 && each[0] === 'Record<string, unknown>')) parts.push(each.length > 1 ? each.map(wrap).join(' | ') : each[0]!);
    }
    if (parts.length === 0) return 'unknown';
    return parts.join(' & ');
  };
  const wrap = (t: string) => (/[|&]/.test(t) && !/^\(.*\)$/.test(t) ? `(${t})` : t);
  const objectType = (s: Record<string, unknown>, depth: number): string => {
    const props = isObject(s.properties) ? s.properties : {};
    const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
    const pad = '  '.repeat(depth + 1);
    const lines = Object.entries(props).map(([key, sub]) =>
      `${isObject(sub) ? doc(sub, pad) : ''}${pad}${isObject(sub) && sub.readOnly === true ? 'readonly ' : ''}${propKey(key)}${required.has(key) ? '' : '?'}: ${type(sub, depth + 1)};`);
    const extra = s.additionalProperties;
    if (extra !== undefined && extra !== false) {
      // Every declared property must fit the index signature, so their types join it.
      const values = [type(extra, depth + 1), ...Object.values(props).map((p) => type(p, depth + 1))];
      const unique = [...new Set(values)];
      lines.push(`${pad}[key: string]: ${unique.includes('unknown') ? 'unknown' : unique.map(wrap).join(' | ')}${Object.keys(props).some((k) => !required.has(k)) && !unique.includes('unknown') ? ' | undefined' : ''};`);
    } else if (extra === undefined && Object.keys(props).length === 0 && !isObject(s.patternProperties)) {
      return 'Record<string, unknown>';
    }
    if (isObject(s.patternProperties) && extra === undefined) lines.push(`${pad}[key: string]: unknown;`);
    if (!lines.length) return '{}';
    return `{\n${lines.join('\n')}\n${'  '.repeat(depth)}}`;
  };

  const declared = new Map<string, string>();
  const declare = (name: string, schema: unknown) => {
    const t = type(schema, 0);
    declared.set(name, t);
    const comment = isObject(schema) ? doc(schema, '') : '';
    // Only a lone object type can be an interface; an intersection or union (allOf at the root) needs a type alias.
    if (t.startsWith('{\n') && closingBrace(t) === t.length - 1) out.push(`${comment}export interface ${name} ${t}`);
    else out.push(`${comment}export type ${name} = ${t};`);
  };
  declare(rootType, root);
  for (const [key, schema] of Object.entries(defs)) declare(names.get(`#/$defs/${key}`)!, schema);
  // Types that only name each other (A = B, B = A) describe no value; TypeScript refuses them (TS2456).
  for (const start of declared.keys()) {
    const chain = [start];
    for (let next = declared.get(start)!; declared.has(next); next = declared.get(next)!) {
      if (next === start) throw new ToolError(`The $refs ${[...chain, start].join(' → ')} only point at each other, so they describe no value; give one of them a type`);
      if (chain.includes(next)) break;
      chain.push(next);
    }
  }
  return out.join('\n\n');
}

export const jsonSchemaToTs: Engine = {
  id: 'json-schema-to-ts',
  params: {
    schema: { type: 'text', description: 'The JSON Schema, as JSON or YAML.', required: true },
    rootName: { type: 'string', description: 'Name for the root type; empty uses the schema\'s title, or Root.', default: '' },
  },
  run({ schema, rootName }) {
    const root = readDoc(schema);
    if (!isObject(root)) throw new ToolError('The schema must be a JSON object');
    return { text: schemaToTs(root, rootName.trim()) };
  },
};
