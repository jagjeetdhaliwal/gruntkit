import { ToolError, type Engine } from '../../registry.ts';
import { isObject, parseJson } from './json-tools.ts';

// One description of "what values were seen here", built by merging every
// sample at a position; TypeScript and JSON Schema are two printings of it.

export interface Shape {
  null: boolean;
  boolean: boolean;
  integer: boolean;
  /** A number with a fractional part was seen. */
  fraction: boolean;
  string: boolean;
  /** Merged shape of every element of every array seen here. */
  items?: Shape;
  /** `seen` counts the objects merged, so a property with a lower count is optional. */
  object?: { seen: number; props: Map<string, { shape: Shape; seen: number }> };
}

export const empty = (): Shape => ({ null: false, boolean: false, integer: false, fraction: false, string: false });

/** A whole number written with a decimal point or exponent, such as 1.0 or 1e3, which typed languages read as floating point. */
export class FloatLiteral {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}

/** Parse already-checked JSON, keeping 1.0 and 1e3 apart from 1 where the runtime shows each number's source text. */
export function parseWithFloats(input: string): unknown {
  type Context = { source?: string };
  const reviver = (_key: string, value: unknown, context?: Context) =>
    typeof value === 'number' && Number.isInteger(value) && /[.eE]/.test(context?.source ?? '') ? new FloatLiteral(value) : value;
  return JSON.parse(input, reviver as (key: string, value: unknown) => unknown);
}

export function observe(shape: Shape, value: unknown): void {
  if (value === null) shape.null = true;
  else if (value instanceof FloatLiteral) shape.fraction = true;
  else if (typeof value === 'boolean') shape.boolean = true;
  else if (typeof value === 'number') {
    if (Number.isInteger(value)) shape.integer = true;
    else shape.fraction = true;
  } else if (typeof value === 'string') shape.string = true;
  else if (Array.isArray(value)) {
    shape.items ??= empty();
    for (const item of value) observe(shape.items, item);
  } else if (isObject(value)) {
    shape.object ??= { seen: 0, props: new Map() };
    shape.object.seen++;
    for (const [key, child] of Object.entries(value)) {
      let prop = shape.object.props.get(key);
      if (!prop) shape.object.props.set(key, (prop = { shape: empty(), seen: 0 }));
      prop.seen++;
      observe(prop.shape, child);
    }
  }
}

const isEmpty = (shape: Shape) =>
  !(shape.null || shape.boolean || shape.integer || shape.fraction || shape.string || shape.items || shape.object);

// ------------------------------------------------------------- TypeScript

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function pascal(text: string): string {
  const name = text.split(/[^\p{L}\p{N}_$]+/u).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');
  return /^[\p{L}_$]/u.test(name) ? name : `_${name}`;
}

function toTypeScript(root: Shape, rootName: string): string {
  const used = new Set<string>();
  const declarations: string[] = [];
  const reserve = (wanted: string): string => {
    let name = wanted;
    for (let n = 2; used.has(name); n++) name = `${wanted}${n}`;
    used.add(name);
    return name;
  };
  const typeOf = (shape: Shape, hint: string): string => {
    const parts: string[] = [];
    if (shape.string) parts.push('string');
    if (shape.integer || shape.fraction) parts.push('number');
    if (shape.boolean) parts.push('boolean');
    if (shape.object) parts.push(declare(shape.object, hint));
    if (shape.items) {
      const item = typeOf(shape.items, `${hint}Item`);
      parts.push(item.includes(' | ') ? `(${item})[]` : `${item}[]`);
    }
    if (shape.null) parts.push('null');
    return parts.length ? parts.join(' | ') : 'unknown';
  };
  const declare = (object: NonNullable<Shape['object']>, hint: string): string => {
    const name = reserve(hint);
    const slot = declarations.push('') - 1;
    const lines = [...object.props].map(([key, prop]) => {
      const label = IDENTIFIER.test(key) ? key : JSON.stringify(key);
      return `  ${label}${prop.seen < object.seen ? '?' : ''}: ${typeOf(prop.shape, pascal(key))};`;
    });
    declarations[slot] = lines.length ? `export interface ${name} {\n${lines.join('\n')}\n}` : `export interface ${name} {}`;
    return name;
  };
  const plainObject = root.object && !(root.null || root.boolean || root.integer || root.fraction || root.string || root.items);
  if (plainObject) declare(root.object!, rootName);
  else {
    used.add(rootName);
    const slot = declarations.push('') - 1;
    declarations[slot] = `export type ${rootName} = ${typeOf(root, rootName)};`;
  }
  return declarations.join('\n\n');
}

export const jsonToTypescript: Engine = {
  id: 'json-to-typescript',
  params: {
    input: { type: 'text', description: 'A sample JSON document.', required: true },
    rootName: { type: 'string', description: 'Name of the top-level type.', default: 'Root' },
  },
  run({ input, rootName }) {
    if (!IDENTIFIER.test(rootName)) throw new ToolError('rootName must be a valid identifier, such as Root or ApiResponse');
    const shape = empty();
    observe(shape, parseJson(input));
    return { text: toTypeScript(shape, rootName) };
  },
};

// ------------------------------------------------------------ JSON Schema

function toSchema(shape: Shape): Record<string, unknown> {
  const options: Record<string, unknown>[] = [];
  if (shape.object) {
    const required = [...shape.object.props].filter(([, prop]) => prop.seen === shape.object!.seen).map(([key]) => key);
    options.push({
      type: 'object',
      properties: Object.fromEntries([...shape.object.props].map(([key, prop]) => [key, toSchema(prop.shape)])),
      ...(required.length ? { required } : {}),
    });
  }
  if (shape.items) options.push({ type: 'array', ...(isEmpty(shape.items) ? {} : { items: toSchema(shape.items) }) });
  if (shape.string) options.push({ type: 'string' });
  if (shape.fraction) options.push({ type: 'number' });
  else if (shape.integer) options.push({ type: 'integer' });
  if (shape.boolean) options.push({ type: 'boolean' });
  if (shape.null) options.push({ type: 'null' });
  if (options.length === 0) return {};
  if (options.length === 1) return options[0]!;
  if (options.every((option) => Object.keys(option).length === 1)) return { type: options.map((option) => option.type) };
  return { anyOf: options };
}

export const jsonSchema: Engine = {
  id: 'json-schema',
  params: {
    input: { type: 'text', description: 'A sample JSON document.', required: true },
  },
  run({ input }) {
    const shape = empty();
    observe(shape, parseJson(input));
    const schema = { $schema: 'https://json-schema.org/draft/2020-12/schema', ...toSchema(shape) };
    return { text: JSON.stringify(schema, null, 2), data: schema };
  },
};
