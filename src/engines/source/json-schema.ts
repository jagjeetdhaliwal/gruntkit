import { ToolError, type Engine } from '../../registry.ts';
import { formatPath, isObject, parseJson, type PathPart } from '../data/json-tools.ts';
import { parseYaml } from '../data/yaml.ts';
import { checkRegexTime } from '../patterns.ts';

// A JSON Schema validator written for this tool (no code generation, so it
// runs under a strict Content-Security-Policy). It covers draft 2020-12 and
// the older drafts' spellings (items as an array, additionalItems,
// dependencies, definitions), including unevaluatedProperties and
// unevaluatedItems. $ref works within the schema: JSON pointers, $anchor and
// $id-relative names; references to other files are reported as unsupported.
// "format" is checked for common formats only when asked, as the spec makes
// it an annotation by default.

type Schema = boolean | Record<string, unknown>;
export interface Issue { path: string; keyword: string; message: string; schemaPath: string }

interface Result { valid: boolean; props: Set<string>; items: number; allItems: boolean }

const ok = (): Result => ({ valid: true, props: new Set(), items: 0, allItems: false });

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => deepEqual(x, (b as unknown[])[i]));
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b as object, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const FORMATS: Record<string, (s: string) => boolean> = {
  email: (s) => /^[^\s@"(),:;<>[\]\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(s),
  date: (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s),
  time: (s) => /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/i.test(s),
  'date-time': (s) => {
    const m = /^(\d{4}-\d{2}-\d{2})[Tt](.+)$/.exec(s);
    return !!m && FORMATS.date!(m[1]!) && FORMATS.time!(m[2]!);
  },
  uri: (s) => /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]*$/.test(s),
  uuid: (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
  ipv4: (s) => /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(s),
  ipv6: (s) => {
    if (!/^[0-9A-Fa-f:.]+$/.test(s) || (s.match(/::/g) ?? []).length > 1) return false;
    const parts = s.split(':');
    const v4 = parts.at(-1)!.includes('.');
    if (v4 && !FORMATS.ipv4!(parts.at(-1)!)) return false;
    const groups = parts.length + (v4 ? 1 : 0);
    return s.includes('::') ? groups <= 8 : groups === 8 && parts.every((p, i) => (v4 && i === parts.length - 1) || /^[0-9A-Fa-f]{1,4}$/.test(p));
  },
  hostname: (s) => s.length <= 253 && /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(s),
  regex: (s) => { try { new RegExp(s, 'u'); return true; } catch { return false; } },
};

const decodePointer = (token: string) => decodeURIComponent(token).replace(/~1/g, '/').replace(/~0/g, '~');

export function validateSchema(root: Schema, instance: unknown, { formats, maxIssues = 100 }: { formats: boolean; maxIssues?: number }): Issue[] {
  const issues: Issue[] = [];
  const anchors = new Map<string, Schema>();
  // Index $id and $anchor names so references can find them.
  const index = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(index); return; }
    if (!isObject(node)) return;
    if (typeof node.$anchor === 'string') anchors.set(`#${node.$anchor}`, node);
    if (typeof node.$dynamicAnchor === 'string') anchors.set(`#${node.$dynamicAnchor}`, node);
    if (typeof node.$id === 'string' && node !== root) anchors.set(node.$id, node);
    for (const [key, value] of Object.entries(node)) if (key !== 'enum' && key !== 'const' && key !== 'examples' && key !== 'default') index(value);
  };
  index(root);
  const rootId = isObject(root) && typeof root.$id === 'string' ? root.$id.replace(/#$/, '') : '';

  const resolve = (ref: string): Schema => {
    let target = ref;
    if (rootId && target.startsWith(rootId)) target = target.slice(rootId.length);
    if (target === '' || target === '#') return root;
    if (anchors.has(target)) return anchors.get(target)!;
    if (target.startsWith('#/')) {
      let node: unknown = root;
      for (const token of target.slice(2).split('/').map(decodePointer)) {
        node = Array.isArray(node) ? node[Number(token)] : isObject(node) ? node[token] : undefined;
        if (node === undefined) throw new ToolError(`$ref "${ref}" points at nothing in the schema`);
      }
      if (typeof node !== 'boolean' && !isObject(node)) throw new ToolError(`$ref "${ref}" does not point at a schema`);
      return node as Schema;
    }
    const hash = target.indexOf('#');
    const base = hash >= 0 ? target.slice(0, hash) : target;
    if (anchors.has(base)) {
      const doc = anchors.get(base)!;
      const rest = hash >= 0 ? target.slice(hash) : '';
      if (!rest || rest === '#') return doc;
    }
    throw new ToolError(`$ref "${ref}" points outside this schema; paste the referenced schema into $defs and refer to it as "#/$defs/..."`);
  };

  let depth = 0;
  const check = (schema: Schema, value: unknown, path: PathPart[], spath: string, report: boolean): Result => {
    if (schema === true) return ok();
    if (schema === false) {
      if (report) issues.push({ path: formatPath(path) || '$', keyword: 'false', message: 'no value is allowed here', schemaPath: spath });
      return { ...ok(), valid: false };
    }
    if (!isObject(schema)) throw new ToolError(`The schema at ${spath || '#'} must be an object or a boolean`);
    if (++depth > 500) throw new ToolError('The schema refers to itself without end ($ref loop)');
    const result = ok();
    const fail = (keyword: string, message: string, at: PathPart[] = path) => {
      result.valid = false;
      if (report && issues.length < maxIssues) issues.push({ path: formatPath(at) || '$', keyword, message, schemaPath: `${spath}/${keyword}` });
    };
    const merge = (r: Result) => {
      for (const p of r.props) result.props.add(p);
      result.items = Math.max(result.items, r.items);
      result.allItems ||= r.allItems;
    };
    const sub = (s: unknown, v: unknown, p: PathPart[], sp: string, rep = report) => check(s as Schema, v, p, sp, rep);
    const t = typeOf(value);
    const S = schema;

    if (typeof S.$ref === 'string') {
      const r = sub(resolve(S.$ref), value, path, `${spath}/$ref`);
      if (!r.valid) result.valid = false; else merge(r);
    }
    if (typeof S.$dynamicRef === 'string') {
      const r = sub(resolve(S.$dynamicRef), value, path, `${spath}/$dynamicRef`);
      if (!r.valid) result.valid = false; else merge(r);
    }
    if (S.type !== undefined) {
      const types = Array.isArray(S.type) ? S.type as string[] : [S.type as string];
      const matches = types.some((want) => want === t || (want === 'number' && t === 'integer') || (want === 'integer' && t === 'number' && Number.isInteger(value)));
      if (!matches) fail('type', `expected ${types.join(' or ')}, got ${t === 'integer' ? 'number' : t}`);
    }
    if (Array.isArray(S.enum) && !S.enum.some((option) => deepEqual(option, value))) fail('enum', `must be one of ${S.enum.map((x) => JSON.stringify(x)).join(', ')}`);
    if ('const' in S && !deepEqual(S.const, value)) fail('const', `must equal ${JSON.stringify(S.const)}`);

    if (typeof value === 'number') {
      const n = value;
      if (typeof S.multipleOf === 'number') {
        const q = n / S.multipleOf;
        if (!Number.isFinite(q) || Math.abs(q - Math.round(q)) > 1e-9 * Math.max(1, Math.abs(q))) fail('multipleOf', `must be a multiple of ${S.multipleOf}`);
      }
      if (typeof S.maximum === 'number' && n > S.maximum) fail('maximum', `must be at most ${S.maximum}`);
      if (typeof S.minimum === 'number' && n < S.minimum) fail('minimum', `must be at least ${S.minimum}`);
      if (typeof S.exclusiveMaximum === 'number' && n >= S.exclusiveMaximum) fail('exclusiveMaximum', `must be less than ${S.exclusiveMaximum}`);
      if (typeof S.exclusiveMinimum === 'number' && n <= S.exclusiveMinimum) fail('exclusiveMinimum', `must be greater than ${S.exclusiveMinimum}`);
      // Draft 4 spelling: exclusiveMaximum: true alongside maximum.
      if (S.exclusiveMaximum === true && typeof S.maximum === 'number' && n >= S.maximum) fail('exclusiveMaximum', `must be less than ${S.maximum}`);
      if (S.exclusiveMinimum === true && typeof S.minimum === 'number' && n <= S.minimum) fail('exclusiveMinimum', `must be greater than ${S.minimum}`);
    }
    if (typeof value === 'string') {
      const length = [...value].length;
      if (typeof S.maxLength === 'number' && length > S.maxLength) fail('maxLength', `must be at most ${S.maxLength} characters (has ${length})`);
      if (typeof S.minLength === 'number' && length < S.minLength) fail('minLength', `must be at least ${S.minLength} characters (has ${length})`);
      if (typeof S.pattern === 'string') {
        let regex: RegExp;
        try { regex = new RegExp(S.pattern, 'u'); } catch { throw new ToolError(`The pattern ${JSON.stringify(S.pattern)} at ${spath || '#'} is not a valid regular expression`); }
        if (!regex.test(value)) fail('pattern', `must match the pattern ${S.pattern}`);
      }
      if (formats && typeof S.format === 'string' && FORMATS[S.format] && !FORMATS[S.format]!(value)) fail('format', `is not a valid ${S.format}`);
    }
    if (Array.isArray(value)) {
      const arr = value;
      if (typeof S.maxItems === 'number' && arr.length > S.maxItems) fail('maxItems', `must have at most ${S.maxItems} items (has ${arr.length})`);
      if (typeof S.minItems === 'number' && arr.length < S.minItems) fail('minItems', `must have at least ${S.minItems} items (has ${arr.length})`);
      if (S.uniqueItems === true) {
        outer: for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
          if (deepEqual(arr[i], arr[j])) { fail('uniqueItems', `items ${i} and ${j} are the same; items must be unique`); break outer; }
        }
      }
      const prefix = Array.isArray(S.prefixItems) ? S.prefixItems : Array.isArray(S.items) ? S.items : undefined;
      let covered = 0;
      if (prefix) {
        prefix.forEach((s, i) => { if (i < arr.length) { if (!sub(s, arr[i], [...path, i], `${spath}/${Array.isArray(S.prefixItems) ? 'prefixItems' : 'items'}/${i}`).valid) result.valid = false; } });
        covered = Math.min(prefix.length, arr.length);
        result.items = Math.max(result.items, covered);
      }
      const rest = Array.isArray(S.items) ? S.additionalItems : S.items;
      const restKey = Array.isArray(S.items) ? 'additionalItems' : 'items';
      if (rest !== undefined && !(Array.isArray(S.items) && !prefix)) {
        for (let i = covered; i < arr.length; i++) if (!sub(rest, arr[i], [...path, i], `${spath}/${restKey}`).valid) result.valid = false;
        result.allItems = true;
      }
      if (S.contains !== undefined) {
        const hits = arr.filter((item) => sub(S.contains, item, path, `${spath}/contains`, false).valid).length;
        const min = typeof S.minContains === 'number' ? S.minContains : 1;
        if (hits < min) fail('contains', min === 1 ? 'must contain at least one item matching "contains"' : `must contain at least ${min} items matching "contains" (has ${hits})`);
        if (typeof S.maxContains === 'number' && hits > S.maxContains) fail('maxContains', `must contain at most ${S.maxContains} items matching "contains" (has ${hits})`);
      }
    }
    if (isObject(value)) {
      const keys = Object.keys(value);
      if (typeof S.maxProperties === 'number' && keys.length > S.maxProperties) fail('maxProperties', `must have at most ${S.maxProperties} properties`);
      if (typeof S.minProperties === 'number' && keys.length < S.minProperties) fail('minProperties', `must have at least ${S.minProperties} properties`);
      if (Array.isArray(S.required)) for (const key of S.required as string[]) if (!Object.hasOwn(value, key)) fail('required', `is missing the required property "${key}"`);
      const deps = { ...(isObject(S.dependencies) ? S.dependencies : {}), ...(isObject(S.dependentRequired) ? S.dependentRequired : {}), ...(isObject(S.dependentSchemas) ? S.dependentSchemas : {}) };
      for (const [key, dep] of Object.entries(deps)) {
        if (!Object.hasOwn(value, key)) continue;
        if (Array.isArray(dep)) { for (const other of dep as string[]) if (!Object.hasOwn(value, other)) fail('dependentRequired', `has "${key}", so it also needs "${other}"`); }
        else { const r = sub(dep, value, path, `${spath}/dependentSchemas/${key}`); if (!r.valid) result.valid = false; else merge(r); }
      }
      const props = isObject(S.properties) ? S.properties : {};
      const patterns = isObject(S.patternProperties) ? Object.entries(S.patternProperties).map(([p, s]) => [new RegExp(p, 'u'), s, p] as const) : [];
      for (const key of keys) {
        let matched = false;
        if (Object.hasOwn(props, key)) {
          matched = true;
          if (!sub(props[key], value[key], [...path, key], `${spath}/properties/${key}`).valid) result.valid = false;
        }
        for (const [regex, s, p] of patterns) {
          if (regex.test(key)) {
            matched = true;
            if (!sub(s, value[key], [...path, key], `${spath}/patternProperties/${p}`).valid) result.valid = false;
          }
        }
        if (matched) result.props.add(key);
        else if (S.additionalProperties !== undefined) {
          if (S.additionalProperties === false) fail('additionalProperties', `has the property "${key}", which the schema does not allow`, [...path, key]);
          else if (!sub(S.additionalProperties, value[key], [...path, key], `${spath}/additionalProperties`).valid) result.valid = false;
          result.props.add(key);
        }
        if (S.propertyNames !== undefined && !sub(S.propertyNames, key, [...path, key], `${spath}/propertyNames`, false).valid) fail('propertyNames', `the property name "${key}" is not allowed`, [...path, key]);
      }
    }
    // Combinators.
    if (Array.isArray(S.allOf)) S.allOf.forEach((s, i) => { const r = sub(s, value, path, `${spath}/allOf/${i}`); if (!r.valid) result.valid = false; else merge(r); });
    if (Array.isArray(S.anyOf)) {
      const results = S.anyOf.map((s, i) => sub(s, value, path, `${spath}/anyOf/${i}`, false));
      if (!results.some((r) => r.valid)) fail('anyOf', `must match at least one schema in anyOf (matches none of ${results.length})`);
      results.filter((r) => r.valid).forEach(merge);
    }
    if (Array.isArray(S.oneOf)) {
      const results = S.oneOf.map((s, i) => sub(s, value, path, `${spath}/oneOf/${i}`, false));
      const passing = results.filter((r) => r.valid);
      if (passing.length !== 1) fail('oneOf', `must match exactly one schema in oneOf (matches ${passing.length === 0 ? 'none' : results.map((r, i) => (r.valid ? i : -1)).filter((i) => i >= 0).join(' and ')})`);
      else merge(passing[0]!);
    }
    if (S.not !== undefined && sub(S.not, value, path, `${spath}/not`, false).valid) fail('not', 'must not match the "not" schema');
    if (S.if !== undefined) {
      const cond = sub(S.if, value, path, `${spath}/if`, false);
      if (cond.valid) { merge(cond); if (S.then !== undefined) { const r = sub(S.then, value, path, `${spath}/then`); if (!r.valid) result.valid = false; else merge(r); } }
      else if (S.else !== undefined) { const r = sub(S.else, value, path, `${spath}/else`); if (!r.valid) result.valid = false; else merge(r); }
    }
    // Unevaluated keywords look at what every other keyword above has covered.
    if (S.unevaluatedProperties !== undefined && isObject(value)) {
      for (const key of Object.keys(value)) {
        if (result.props.has(key)) continue;
        if (S.unevaluatedProperties === false) fail('unevaluatedProperties', `has the property "${key}", which no part of the schema covers`, [...path, key]);
        else if (!sub(S.unevaluatedProperties, value[key], [...path, key], `${spath}/unevaluatedProperties`).valid) result.valid = false;
        result.props.add(key);
      }
    }
    if (S.unevaluatedItems !== undefined && Array.isArray(value) && !result.allItems) {
      const containsHits = S.contains !== undefined ? value.map((item) => sub(S.contains, item, path, '', false).valid) : [];
      for (let i = result.items; i < value.length; i++) {
        if (containsHits[i]) continue;
        if (S.unevaluatedItems === false) fail('unevaluatedItems', `item ${i} is not covered by any part of the schema`, [...path, i]);
        else if (!sub(S.unevaluatedItems, value[i], [...path, i], `${spath}/unevaluatedItems`).valid) result.valid = false;
      }
      result.allItems = true;
    }
    depth--;
    return result;
  };
  check(root, instance, [], '#', true);
  return issues;
}

function readDoc(text: string, what: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new ToolError(`"${what}" is empty`);
  if (/^[[{"]/.test(trimmed) || /^(true|false|null|-?\d)/.test(trimmed)) return parseJson(text, `${what} JSON`);
  return parseYaml(text);
}

/** Every object in a JSON value, without recursion (documents may nest deeply). */
function objectsIn(value: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (Array.isArray(v)) for (const item of v) stack.push(item);
    else if (isObject(v)) { found.push(v as Record<string, unknown>); for (const item of Object.values(v)) stack.push(item); }
  }
  return found;
}

/** Every string in a JSON value, and with `keys` every property name too. */
function stringsIn(value: unknown, keys: boolean): string[] {
  const found: string[] = [];
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'string') found.push(v);
    else if (Array.isArray(v)) for (const item of v) stack.push(item);
    else if (isObject(v)) for (const [k, item] of Object.entries(v)) { if (keys) found.push(k); stack.push(item); }
  }
  return found;
}

const TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'];
const SCHEMA_MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'];
const SCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const SCHEMA_ONES = ['not', 'if', 'then', 'else', 'additionalProperties', 'additionalItems', 'unevaluatedProperties', 'unevaluatedItems', 'contains', 'propertyNames', 'contentSchema', 'items'];
const COUNTS = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'minContains', 'maxContains'];

/** The type name a misspelt one was probably meant to be (within 2 edits). */
function nearestTypeName(name: string): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
      row = next;
    }
    return row[b.length]!;
  };
  return TYPES.map((t) => ({ t, d: distance(name.toLowerCase(), t) })).sort((a, b) => a.d - b.d).find((x) => x.d <= 2)?.t;
}

/**
 * Refuse a schema whose own keywords are malformed (a misspelt type, a word where a number belongs), which
 * would otherwise be reported as the document's fault. Walks subschemas only, not enum or const values.
 */
function checkSchema(root: Schema): void {
  const stack: { node: unknown; at: string }[] = [{ node: root, at: '#' }];
  const bad = (at: string, message: string): never => { throw new ToolError(`The schema is invalid: at ${at}, ${message}`); };
  while (stack.length) {
    const { node, at } = stack.pop()!;
    if (typeof node === 'boolean') continue;
    if (!isObject(node)) bad(at, `a schema must be an object or true/false, not ${JSON.stringify(node)}`);
    const o = node as Record<string, unknown>;
    if ('type' in o) {
      const types = Array.isArray(o.type) ? o.type : [o.type];
      for (const t of types) {
        if (typeof t === 'string' && TYPES.includes(t)) continue;
        if (typeof t === 'string') { const near = nearestTypeName(t); bad(`${at}/type`, `"${t}" is not a JSON Schema type (${TYPES.join(', ')})${near ? `; did you mean "${near}"?` : ''}`); }
        bad(`${at}/type`, `"type" must be a type name or a list of them, not ${JSON.stringify(t)}`);
      }
    }
    for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']) {
      // Draft 4 wrote exclusiveMinimum and exclusiveMaximum as true/false.
      if (key in o && typeof o[key] !== 'number' && !(key.startsWith('exclusive') && typeof o[key] === 'boolean')) bad(`${at}/${key}`, `"${key}" must be a number, not ${JSON.stringify(o[key])}`);
    }
    if (typeof o.multipleOf === 'number' && !(o.multipleOf > 0)) bad(`${at}/multipleOf`, '"multipleOf" must be greater than 0');
    for (const key of COUNTS) if (key in o && !(Number.isInteger(o[key]) && (o[key] as number) >= 0)) bad(`${at}/${key}`, `"${key}" must be a whole number of 0 or more, not ${JSON.stringify(o[key])}`);
    if ('required' in o && typeof o.required !== 'boolean' && !(Array.isArray(o.required) && o.required.every((r) => typeof r === 'string'))) bad(`${at}/required`, '"required" must be a list of property names');
    if ('enum' in o && !Array.isArray(o.enum)) bad(`${at}/enum`, '"enum" must be a list of allowed values');
    if (typeof o.pattern === 'string' && !compiles(o.pattern)) bad(`${at}/pattern`, `the pattern ${JSON.stringify(o.pattern)} is not a valid regular expression`);
    for (const key of SCHEMA_MAPS) if (isObject(o[key])) for (const [name, sub] of Object.entries(o[key] as object)) stack.push({ node: sub, at: `${at}/${key}/${name}` });
    for (const key of SCHEMA_LISTS) if (Array.isArray(o[key])) (o[key] as unknown[]).forEach((sub, i) => stack.push({ node: sub, at: `${at}/${key}/${i}` }));
    for (const key of SCHEMA_ONES) {
      if (!(key in o)) continue;
      if (key === 'items' && Array.isArray(o.items)) o.items.forEach((sub, i) => stack.push({ node: sub, at: `${at}/items/${i}` }));
      else stack.push({ node: o[key], at: `${at}/${key}` });
    }
    // Draft 7 dependencies: a schema, or a list of property names.
    if (isObject(o.dependencies)) for (const [name, sub] of Object.entries(o.dependencies)) if (!Array.isArray(sub)) stack.push({ node: sub, at: `${at}/dependencies/${name}` });
  }
}

const compiles = (pattern: string) => { try { new RegExp(pattern, 'u'); return true; } catch { return false; } };

export const jsonSchemaValidate: Engine = {
  id: 'json-schema-validate',
  params: {
    schema: { type: 'text', description: 'The JSON Schema, as JSON or YAML.', required: true },
    input: { type: 'text', description: 'The JSON (or YAML) document to check.', required: true },
    formats: { type: 'boolean', description: 'Also check "format" for email, date, time, date-time, uri, uuid, ipv4, ipv6, hostname and regex. Off follows the spec, where format is only a note.', default: true },
  },
  async run({ schema, input, formats }, platform) {
    const s = readDoc(schema, 'schema');
    if (typeof s !== 'boolean' && !isObject(s)) throw new ToolError('The schema must be a JSON object or true/false');
    checkSchema(s as Schema);
    const instance = readDoc(input, 'input');
    // The schema's patterns run over the document's strings: refuse one that backtracks without end first.
    const texts = [...new Set(stringsIn(instance, true))];
    const patterns = new Set<string>();
    for (const node of objectsIn(s)) {
      if (typeof node.pattern === 'string') patterns.add(node.pattern);
      if (isObject(node.patternProperties)) for (const key of Object.keys(node.patternProperties)) patterns.add(key);
    }
    await checkRegexTime(platform, [...patterns].filter(compiles).map((p) => ({ source: p, flags: 'u', inputs: texts, what: `The pattern ${JSON.stringify(p.length > 60 ? `${p.slice(0, 60)}…` : p)}` })));
    const issues = validateSchema(s as Schema, instance, { formats });
    const text = issues.length === 0 ? 'valid' : `invalid: ${issues.length === 100 ? 'at least ' : ''}${issues.length} problem${issues.length === 1 ? '' : 's'}\n${issues.map((i) => `${i.path}: ${i.message} (${i.schemaPath})`).join('\n')}`;
    return { text, data: { valid: issues.length === 0, issues } };
  },
};
