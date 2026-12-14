import { ToolError, type Engine } from '../../registry.ts';
import { isObject, parseJson } from '../data/json-tools.ts';
import { parseYaml } from '../data/yaml.ts';
import { maxOf } from '../extremes.ts';

// Read an OpenAPI 3.x or Swagger 2.0 document: list its endpoints and check
// the rules that most often break generated clients and docs.

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

interface Issue { level: 'error' | 'warning'; path: string; message: string }

export function readOpenApi(input: string) {
  const text = input.trim();
  if (!text) throw new ToolError('"input" is empty');
  const doc = text.startsWith('{') ? parseJson(text, 'OpenAPI JSON') : parseYaml(text);
  if (!isObject(doc)) throw new ToolError('The document must be a JSON or YAML object');
  const issues: Issue[] = [];
  const error = (path: string, message: string) => issues.push({ level: 'error', path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'warning', path, message });
  const swagger = doc.swagger === '2.0';
  const version = swagger ? '2.0' : typeof doc.openapi === 'string' ? doc.openapi : '';
  if (!swagger && !/^3\.[01]\.\d+$/.test(version)) {
    if (doc.swagger !== undefined) throw new ToolError(`swagger: ${String(doc.swagger)} is not supported; only "2.0" exists`);
    throw new ToolError('This is not an OpenAPI document: it needs openapi: 3.x.y (or swagger: "2.0") at the top');
  }
  const info = isObject(doc.info) ? doc.info : undefined;
  if (!info) error('info', 'is required');
  else {
    if (typeof info.title !== 'string') error('info.title', 'is required');
    if (typeof info.version !== 'string') error('info.version', typeof info.version === 'number' ? 'must be text; quote it' : 'is required');
  }
  // $ref targets must exist.
  const resolve = (ref: string): unknown => {
    if (!ref.startsWith('#/')) return undefined;
    let node: unknown = doc;
    for (const part of ref.slice(2).split('/').map((p) => decodeURIComponent(p).replace(/~1/g, '/').replace(/~0/g, '~'))) {
      node = isObject(node) ? node[part] : Array.isArray(node) ? node[Number(part)] : undefined;
      if (node === undefined) return undefined;
    }
    return node;
  };
  const refs = (node: unknown, path: string) => {
    if (Array.isArray(node)) node.forEach((n, i) => refs(n, `${path}[${i}]`));
    else if (isObject(node)) {
      if (typeof node.$ref === 'string') {
        if (!node.$ref.startsWith('#')) warn(path, `refers to another file (${node.$ref}), which is not checked`);
        else if (resolve(node.$ref) === undefined) error(path, `$ref ${node.$ref} points at nothing`);
      }
      for (const [k, v] of Object.entries(node)) if (k !== 'example' && k !== 'examples') refs(v, path ? `${path}.${k}` : k);
    }
  };
  refs(doc, '');
  const deref = (node: unknown): unknown => (isObject(node) && typeof node.$ref === 'string' ? resolve(node.$ref) ?? node : node);

  const endpoints: { method: string; path: string; operationId?: string; summary?: string; tags: string[]; deprecated: boolean }[] = [];
  const opIds = new Map<string, string>();
  const paths = doc.paths;
  if (!isObject(paths)) { if (!(version.startsWith('3.1') && doc.webhooks)) error('paths', 'is required'); }
  else {
    const templates = new Map<string, string>();
    for (const [route, item] of Object.entries(paths)) {
      const p = `paths.${route}`;
      if (!route.startsWith('/')) error(p, 'a path must start with /');
      const shape = route.replace(/\{[^}]+\}/g, '{}');
      if (templates.has(shape) && templates.get(shape) !== route) error(p, `clashes with ${templates.get(shape)}: the same path with different parameter names`);
      templates.set(shape, route);
      const item2 = deref(item);
      if (!isObject(item2)) { error(p, 'must be an object'); continue; }
      const pathParams = [...route.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
      const shared = Array.isArray(item2.parameters) ? item2.parameters.map(deref) : [];
      for (const method of METHODS) {
        const op = item2[method];
        if (op === undefined) continue;
        const o = `${p}.${method}`;
        if (!isObject(op)) { error(o, 'must be an object'); continue; }
        const params = [...shared, ...(Array.isArray(op.parameters) ? op.parameters.map(deref) : [])].filter(isObject);
        for (const name of pathParams) {
          const param = params.find((x) => x.in === 'path' && x.name === name);
          if (!param) error(o, `the path parameter {${name}} is not declared in parameters`);
          else if (param.required !== true) error(o, `the path parameter "${name}" must have required: true`);
        }
        for (const param of params) if (param.in === 'path' && !pathParams.includes(String(param.name))) error(o, `declares the path parameter "${String(param.name)}", which is not in the path`);
        const seen = new Set<string>();
        for (const param of params) {
          const key = `${String(param.in)}:${String(param.name)}`;
          if (seen.has(key) && !shared.includes(param)) error(o, `the ${String(param.in)} parameter "${String(param.name)}" is declared twice`);
          seen.add(key);
          if (!['query', 'header', 'path', 'cookie', ...(swagger ? ['body', 'formData'] : [])].includes(String(param.in))) error(o, `parameter "${String(param.name)}" has in: ${String(param.in)}, which is not allowed`);
        }
        if (!isObject(op.responses) || Object.keys(op.responses).length === 0) error(`${o}.responses`, 'at least one response is required');
        else for (const code of Object.keys(op.responses)) if (!/^([1-5]\d\d|[1-5]XX|default)$/.test(code)) error(`${o}.responses.${code}`, 'is not a status code, a range such as 4XX, or default');
        if (typeof op.operationId === 'string') {
          if (opIds.has(op.operationId)) error(`${o}.operationId`, `"${op.operationId}" is also used by ${opIds.get(op.operationId)}`);
          opIds.set(op.operationId, `${method.toUpperCase()} ${route}`);
        } else warn(o, 'has no operationId; generated clients will make up a method name');
        if (!swagger && (method === 'get' || method === 'head' || method === 'delete') && op.requestBody !== undefined) warn(`${o}.requestBody`, `a ${method.toUpperCase()} request body has no defined meaning, and many servers ignore it`);
        endpoints.push({ method: method.toUpperCase(), path: route, operationId: typeof op.operationId === 'string' ? op.operationId : undefined, summary: typeof op.summary === 'string' ? op.summary : undefined, tags: Array.isArray(op.tags) ? op.tags.map(String) : [], deprecated: op.deprecated === true });
      }
    }
  }
  const schemas = swagger ? (isObject(doc.definitions) ? Object.keys(doc.definitions) : []) : isObject(doc.components) && isObject(doc.components.schemas) ? Object.keys(doc.components.schemas) : [];
  const servers = swagger ? (typeof doc.host === 'string' ? [`${Array.isArray(doc.schemes) ? doc.schemes[0] : 'https'}://${doc.host}${typeof doc.basePath === 'string' ? doc.basePath : ''}`] : [])
    : Array.isArray(doc.servers) ? doc.servers.filter(isObject).map((s) => String(s.url)) : [];
  return { version, title: info && typeof info.title === 'string' ? info.title : '', apiVersion: info ? String(info.version ?? '') : '', servers, endpoints, schemas, issues };
}

export const openapiView: Engine = {
  id: 'openapi-view',
  params: { input: { type: 'text', description: 'The OpenAPI 3.0 / 3.1 or Swagger 2.0 document, as YAML or JSON.', required: true } },
  run({ input }) {
    const r = readOpenApi(input);
    const errors = r.issues.filter((i) => i.level === 'error');
    const byTag = new Map<string, typeof r.endpoints>();
    for (const e of r.endpoints) {
      const tag = e.tags[0] ?? '(no tag)';
      byTag.set(tag, [...(byTag.get(tag) ?? []), e]);
    }
    const width = maxOf(r.endpoints.map((e) => e.method.length), 0);
    // The verdict and its problems come first, so a broken spec is seen before the endpoint list.
    const warnings = r.issues.length - errors.length;
    const lines = [
      `${errors.length ? `invalid: ${errors.length} error${errors.length === 1 ? '' : 's'}` : 'valid'}${warnings ? `${errors.length ? ', ' : ' with '}${warnings} warning${warnings === 1 ? '' : 's'}` : ''}`,
      ...r.issues.map((i) => `${i.level === 'error' ? 'error  ' : 'warning'} ${i.path}: ${i.message}`),
      '',
      `${r.title || '(untitled)'} ${r.apiVersion} · ${r.version.startsWith('2') ? 'Swagger' : 'OpenAPI'} ${r.version}`,
      ...(r.servers.length ? [`Servers: ${r.servers.join(', ')}`] : []),
      `${r.endpoints.length} operation${r.endpoints.length === 1 ? '' : 's'}, ${r.schemas.length} schema${r.schemas.length === 1 ? '' : 's'}`,
    ];
    for (const [tag, list] of byTag) {
      lines.push('', `${tag}:`);
      for (const e of list) lines.push(`  ${e.method.padEnd(width)} ${e.path}${e.summary ? `  ${e.summary}` : ''}${e.operationId ? ` [${e.operationId}]` : ''}${e.deprecated ? ' (deprecated)' : ''}`);
    }
    if (r.schemas.length) lines.push('', `Schemas: ${r.schemas.join(', ')}`);
    return { text: lines.join('\n'), data: { ...r, valid: errors.length === 0 } };
  },
};
