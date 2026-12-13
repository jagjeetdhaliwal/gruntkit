import { ToolError, type Engine } from '../../registry.ts';
import { lines, utf8 } from './util.ts';

interface Request {
  method: string;
  url: string;
  headers: [string, string][];
  body: string | null;
  /** Things the output cannot express exactly; printed as comments. */
  notes: string[];
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const hasHeader = (request: Request, name: string) => request.headers.some(([key]) => key.toLowerCase() === name);

// ---------- reading a curl command ----------

const ANSI_C: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

/**
 * Split a POSIX shell command into words. Anything that needs a real shell (variables, pipes) is rejected,
 * unless `variables` is set: then $NAME and ${NAME} are kept as ${NAME}, $(pwd) becomes ${PWD}, and a literal
 * dollar sign is doubled, which is how Docker Compose files write them.
 */
export function shellWords(command: string, options: { program?: string; variables?: boolean } = {}): string[] {
  const { program = 'curl', variables = false } = options;
  const words: string[] = [];
  let word: string | null = null;
  let i = 0;
  const needsShell = (what: string): never => {
    throw new ToolError(`The command uses ${what}, which only a shell can resolve; replace it with its literal value and pass a single ${program} command`);
  };
  const lit = (text: string) => (variables ? text.replaceAll('$', '$$$$') : text);
  /** A variable at `at` when `variables` is on: its Compose spelling and how many characters it spans. */
  const variable = (at: number): [string, number] | undefined => {
    if (!variables) return undefined;
    const rest = command.slice(at);
    const match = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}/.exec(rest) ?? /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
    if (match) return [`\${${match[1]}}`, match[0].length];
    const pwd = /^(?:\$\(\s*pwd\s*\)|`\s*pwd\s*`)/.exec(rest);
    return pwd ? ['${PWD}', pwd[0].length] : undefined;
  };
  const expansion = (at: number) => {
    const next = command[at + 1] ?? '';
    if (command[at] === '`' || /[A-Za-z_{(0-9@*#?!$-]/.test(next)) needsShell(command[at] === '`' ? 'a backtick substitution' : `a shell expansion (${/^\$[{(]?\w*/.exec(command.slice(at))?.[0] ?? '$'})`);
  };
  while (i < command.length) {
    const ch = command[i]!;
    if (/\s/.test(ch)) {
      if (word !== null) words.push(word);
      word = null;
      i++;
    } else if (ch === '#' && word === null) {
      while (i < command.length && command[i] !== '\n') i++;
    } else if (ch === '\\') {
      const next = command[i + 1];
      if (next === undefined) throw new ToolError('The command ends with a dangling backslash');
      if (next === '\n') i += 2;
      else if (next === '\r' && command[i + 2] === '\n') i += 3;
      else {
        word = (word ?? '') + lit(next);
        i += 2;
      }
    } else if (ch === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) throw new ToolError('Unterminated single quote in the command');
      word = (word ?? '') + lit(command.slice(i + 1, end));
      i = end + 1;
    } else if (ch === '"') {
      word ??= '';
      i++;
      for (;;) {
        const c = command[i];
        if (c === undefined) throw new ToolError('Unterminated double quote in the command');
        if (c === '"') break;
        if (c === '\\' && i + 1 < command.length) {
          const next = command[i + 1]!;
          if (next === '\n') i += 2;
          else if ('"\\$`'.includes(next)) {
            word += lit(next);
            i += 2;
          } else {
            word += c;
            i++;
          }
          continue;
        }
        const found = c === '$' || c === '`' ? variable(i) : undefined;
        if (found) {
          word += found[0];
          i += found[1];
          continue;
        }
        if (c === '$' || c === '`') expansion(i);
        word += lit(c);
        i++;
      }
      i++;
    } else if (ch === '$' && command[i + 1] === "'") {
      word ??= '';
      i += 2;
      for (;;) {
        const c = command[i];
        if (c === undefined) throw new ToolError("Unterminated $'...' quote in the command");
        if (c === "'") break;
        if (c !== '\\') {
          word += lit(c);
          i++;
          continue;
        }
        const rest = command.slice(i + 1);
        const numeric = /^(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3}))/.exec(rest);
        if (numeric) {
          const value = parseInt(numeric[1] ?? numeric[2] ?? numeric[3] ?? numeric[4]!, numeric[4] !== undefined ? 8 : 16);
          if (value > 0x10ffff || (numeric[1] !== undefined && value > 0x7f) || (numeric[4] !== undefined && value > 0x7f)) {
            throw new ToolError(`The $'...' escape \\${numeric[0]} is a raw byte above 0x7F, which cannot be represented as text here`);
          }
          word += lit(String.fromCodePoint(value));
          i += 1 + numeric[0].length;
        } else if (rest[0] !== undefined && ANSI_C[rest[0]] !== undefined) {
          word += lit(ANSI_C[rest[0]]!);
          i += 2;
        } else {
          word += c;
          i++;
        }
      }
      i++;
    } else if (ch === '$' || ch === '`') {
      const found = variable(i);
      if (found) {
        word = (word ?? '') + found[0];
        i += found[1];
        continue;
      }
      expansion(i);
      word = (word ?? '') + lit(ch);
      i++;
    } else if ('|&;<>()'.includes(ch)) {
      return needsShell(`the shell operator "${ch}" outside quotes`);
    } else {
      word = (word ?? '') + ch;
      i++;
    }
  }
  if (word !== null) words.push(word);
  return words;
}

type Kind = 'method' | 'header' | 'data' | 'data-raw' | 'data-binary' | 'data-urlencode' | 'json' | 'user' | 'agent' | 'referer' | 'cookie' | 'url' | 'get' | 'head' | 'globoff' | 'skip' | 'skip-arg' | 'file';

const OPTIONS: Record<string, Kind> = {
  '-X': 'method', '--request': 'method', '-H': 'header', '--header': 'header',
  '-d': 'data', '--data': 'data', '--data-ascii': 'data', '--data-raw': 'data-raw', '--data-binary': 'data-binary',
  '--data-urlencode': 'data-urlencode', '--json': 'json', '-u': 'user', '--user': 'user', '-A': 'agent', '--user-agent': 'agent',
  '-e': 'referer', '--referer': 'referer', '-b': 'cookie', '--cookie': 'cookie', '--url': 'url',
  '-G': 'get', '--get': 'get', '-I': 'head', '--head': 'head', '-g': 'globoff', '--globoff': 'globoff',
  '-F': 'file', '--form': 'file', '--form-string': 'file', '-T': 'file', '--upload-file': 'file', '-K': 'file', '--config': 'file',
};
for (const flag of ['-s', '--silent', '-S', '--show-error', '-v', '--verbose', '-i', '--include', '-L', '--location', '-k', '--insecure', '--compressed', '-f', '--fail', '--fail-with-body', '-O', '--remote-name', '-J', '--remote-header-name', '-N', '--no-buffer', '-#', '--progress-bar', '--http1.1', '--http2', '-4', '--ipv4', '-6', '--ipv6', '--no-keepalive', '--location-trusted']) OPTIONS[flag] = 'skip';
for (const flag of ['-o', '--output', '-m', '--max-time', '--connect-timeout', '-w', '--write-out', '--retry', '--retry-delay', '--retry-max-time', '-c', '--cookie-jar', '--cacert', '-E', '--cert', '--key', '-x', '--proxy', '--resolve', '--max-redirs', '-D', '--dump-header', '--limit-rate']) OPTIONS[flag] = 'skip-arg';

const NO_ARG = new Set<Kind>(['get', 'head', 'globoff', 'skip']);

/** Percent-encode as curl does: everything except RFC 3986 unreserved characters. */
const curlEscape = (text: string) => Array.from(utf8(text), (byte) => (/[A-Za-z0-9._~-]/.test(String.fromCharCode(byte)) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)).join('');

const noFile = (option: string): never => {
  throw new ToolError(`${option} reads a local file, which this tool cannot do; inline the content instead`);
};

function parseCurl(command: string): Request {
  const words = shellWords(command.trim().replace(/^\$\s+/, ''));
  if (words[0] !== 'curl') throw new ToolError('input must be a single curl command starting with "curl"');
  const request: Request = { method: '', url: '', headers: [], body: null, notes: [] };
  const urls: string[] = [];
  const data: string[] = [];
  const removed = new Set<string>();
  const skipped: string[] = [];
  let explicitMethod = '';
  let get = false;
  let head = false;
  let json = false;
  let globoff = false;
  let user: string | null = null;

  const apply = (option: string, kind: Kind, value: string) => {
    switch (kind) {
      case 'method': explicitMethod = value; break;
      case 'header': {
        if (value.startsWith('@')) noFile(option);
        const semi = /^([^:;]+);\s*$/.exec(value);
        const at = value.indexOf(':');
        if (semi) request.headers.push([semi[1]!.trim(), '']);
        else if (at <= 0) throw new ToolError(`Header "${value}" is not in "Name: value" form`);
        else if (value.slice(at + 1).trim() === '') removed.add(value.slice(0, at).trim().toLowerCase());
        else request.headers.push([value.slice(0, at).trim(), value.slice(at + 1).trim()]);
        break;
      }
      case 'data': case 'data-binary': case 'json':
        if (value.startsWith('@')) noFile(option);
        if (kind === 'json') json = true;
        data.push(value);
        break;
      case 'data-raw': data.push(value); break;
      case 'data-urlencode': {
        const eq = value.indexOf('=');
        const at = value.indexOf('@');
        if (at >= 0 && (eq < 0 || at < eq)) noFile(option);
        data.push(eq < 0 ? curlEscape(value) : eq === 0 ? curlEscape(value.slice(1)) : `${value.slice(0, eq)}=${curlEscape(value.slice(eq + 1))}`);
        break;
      }
      case 'user':
        if (!value.includes(':')) throw new ToolError(`${option} needs user:password; without a password curl would prompt for one`);
        user = value;
        break;
      case 'agent': request.headers.push(['User-Agent', value]); break;
      case 'referer': request.headers.push(['Referer', value.replace(/;auto$/, '')]); break;
      case 'cookie':
        if (!value.includes('=')) noFile(option);
        request.headers.push(['Cookie', value]);
        break;
      case 'url': urls.push(value); break;
      case 'get': get = true; break;
      case 'head': head = true; break;
      case 'globoff': globoff = true; break;
      case 'skip': skipped.push(option); break;
      case 'skip-arg': skipped.push(`${option} ${value}`); break;
      case 'file': throw new ToolError(`${option} is not supported: multipart forms, uploads and config files need local files`);
    }
  };

  for (let i = 1; i < words.length; i++) {
    const word = words[i]!;
    const take = (option: string): string => {
      const value = words[++i];
      if (value === undefined) throw new ToolError(`${option} needs a value`);
      return value;
    };
    if (word.startsWith('--') && word.length > 2) {
      const kind = OPTIONS[word];
      if (!kind) throw new ToolError(`Unsupported curl option ${word}; remove it or express it as headers and data`);
      apply(word, kind, NO_ARG.has(kind) ? '' : take(word));
    } else if (word.startsWith('-') && word.length > 1) {
      for (let j = 1; j < word.length; j++) {
        const option = `-${word[j]}`;
        const kind = OPTIONS[option];
        if (!kind) throw new ToolError(`Unsupported curl option ${option}; remove it or express it as headers and data`);
        if (NO_ARG.has(kind)) {
          apply(option, kind, '');
          continue;
        }
        apply(option, kind, j + 1 < word.length ? word.slice(j + 1) : take(option));
        break;
      }
    } else urls.push(word);
  }

  if (urls.length !== 1) throw new ToolError(urls.length === 0 ? 'The curl command has no URL' : `The curl command has ${urls.length} URLs (${urls.join(', ')}); pass one request at a time`);
  let url = urls[0]!;
  if (!globoff && (/[{}]/.test(url) || /\[[^\]:]*-[^\]:]*\]/.test(url))) throw new ToolError('The URL uses curl globbing ({a,b} or [1-3]); expand it to one URL first');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
  if (!URL.canParse(url) || !/^https?:/i.test(url)) throw new ToolError(`"${url}" is not a valid http(s) URL`);
  if (json && data.length > 1) throw new ToolError('--json combined with other data options is not supported; pass the body in a single --json');
  if (head && data.length > 0 && !get) throw new ToolError('-I/--head cannot be combined with request data unless -G is also given');

  const body = data.length > 0 ? data.join('&') : null;
  if (get && body !== null) {
    const hashAt = url.indexOf('#');
    const main = hashAt < 0 ? url : url.slice(0, hashAt);
    url = `${main}${main.includes('?') ? '&' : '?'}${body}${hashAt < 0 ? '' : url.slice(hashAt)}`;
  } else request.body = body;
  request.url = url;
  request.method = explicitMethod || (head ? 'HEAD' : request.body !== null ? 'POST' : 'GET');

  if (user !== null && !hasHeader(request, 'authorization')) {
    let binary = '';
    for (const byte of utf8(user)) binary += String.fromCharCode(byte);
    request.headers.push(['Authorization', `Basic ${btoa(binary)}`]);
  }
  if (request.body !== null) {
    const type = json ? 'application/json' : 'application/x-www-form-urlencoded';
    if (!hasHeader(request, 'content-type') && !removed.has('content-type')) request.headers.push(['Content-Type', type]);
    if (json && !hasHeader(request, 'accept') && !removed.has('accept')) request.headers.push(['Accept', 'application/json']);
  }
  if (skipped.length > 0) request.notes.push(`curl options with no equivalent here were dropped: ${skipped.join(', ')}`);
  return request;
}

// ---------- writing snippets ----------

function check(request: Request): Request {
  if (!TOKEN.test(request.method)) throw new ToolError(`"${request.method}" is not a valid HTTP method`);
  if (/^(get|post|put|patch|delete|head|options)$/i.test(request.method)) request.method = request.method.toUpperCase();
  for (const [name, value] of request.headers) {
    if (!TOKEN.test(name)) throw new ToolError(`"${name}" is not a valid HTTP header name`);
    if (/[\r\n\0]/.test(value)) throw new ToolError(`The value of header ${name} contains a line break, which HTTP does not allow`);
  }
  if (request.method === 'HEAD' && request.body !== null) throw new ToolError('A HEAD request cannot carry a body; remove the body or change the method');
  return request;
}

const sh = (text: string) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`);
const js = (text: string) => JSON.stringify(text);
const comments = (request: Request, mark: string) => request.notes.map((note) => `${mark} ${note}\n`).join('');

function toCurl(request: Request): string {
  const parts = ['curl'];
  const implied = request.body !== null ? 'POST' : 'GET';
  if (request.method === 'HEAD') parts[0] += ' --head';
  else if (request.method !== implied) parts[0] += ` --request ${sh(request.method)}`;
  parts[0] += ` ${sh(request.url)}`;
  for (const [name, value] of request.headers) parts.push(`--header ${sh(value === '' ? `${name};` : `${name}: ${value}`)}`);
  if (request.body !== null) {
    // Without this, curl would add its own form Content-Type.
    if (!hasHeader(request, 'content-type')) parts.push(`--header 'Content-Type:'`);
    parts.push(`--data-raw ${sh(request.body)}`);
  }
  return comments(request, '#') + parts.join(' \\\n  ');
}

/** Headers as a JS object literal, or null when a name repeats. */
function headerObject(request: Request, indent: string): string | null {
  const seen = new Set<string>();
  for (const [name] of request.headers) {
    if (seen.has(name.toLowerCase())) return null;
    seen.add(name.toLowerCase());
  }
  return `{\n${request.headers.map(([name, value]) => `${indent}  ${js(name)}: ${js(value)}`).join(',\n')}\n${indent}}`;
}

function toFetch(request: Request): string {
  if (request.body !== null && request.method === 'GET') throw new ToolError('fetch() refuses a body on GET requests; change the method or drop the body');
  const options: string[] = [];
  if (request.method !== 'GET') options.push(`method: ${js(request.method)}`);
  if (request.headers.length > 0) {
    // A repeated header name cannot be an object key; fetch accepts a list of pairs and appends them.
    options.push(`headers: ${headerObject(request, '  ') ?? `[\n${request.headers.map((pair) => `    ${JSON.stringify(pair)}`).join(',\n')}\n  ]`}`);
  }
  if (request.body !== null) options.push(`body: ${js(request.body)}`);
  const notes = [...request.notes];
  if (request.body !== null && !hasHeader(request, 'content-type')) notes.push('fetch adds "Content-Type: text/plain;charset=UTF-8" to a string body when none is set');
  const call = options.length === 0 ? `fetch(${js(request.url)})` : `fetch(${js(request.url)}, {\n${options.map((option) => `  ${option}`).join(',\n')}\n})`;
  return `${notes.map((note) => `// ${note}\n`).join('')}const response = await ${call};`;
}

function toAxios(request: Request): string {
  const merged: Request = { ...request, headers: [], notes: [...request.notes] };
  for (const [name, value] of request.headers) {
    const earlier = merged.headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    if (earlier) earlier[1] = `${earlier[1]}${name.toLowerCase() === 'cookie' ? '; ' : ', '}${value}`;
    else merged.headers.push([name, value]);
  }
  const options = [`method: ${js(/^[A-Z]+$/.test(request.method) ? request.method.toLowerCase() : request.method)}`, `url: ${js(request.url)}`];
  if (merged.headers.length > 0) options.push(`headers: ${headerObject(merged, '  ')}`);
  if (request.body !== null) {
    options.push(`data: ${js(request.body)}`);
    // axios rewrites string bodies sent as JSON (it trims valid JSON and re-encodes anything else); this sends the bytes as given.
    const type = merged.headers.find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? '';
    let untouched = !type.includes('application/json');
    if (!untouched) {
      try {
        JSON.parse(request.body);
        untouched = request.body === request.body.trim();
      } catch { /* not JSON */ }
    }
    if (!untouched) options.push('transformRequest: [(data) => data]');
    if (type === '') merged.notes.push('axios adds "Content-Type: application/x-www-form-urlencoded" to a string body when none is set');
  }
  return `${comments(merged, '//')}const response = await axios({\n${options.map((option) => `  ${option}`).join(',\n')}\n});`;
}

/**
 * A header value as HTTPie reads a request item. HTTPie takes the separator that starts earliest and
 * is longest there, so "Name:=x" would be a JSON field, "Name:@file" a header read from a local file
 * and "Name:=@file" a JSON file; a backslash escapes any separator character, and itself. The name is
 * an HTTP token and holds none of them, so only backslashes and a leading = or @ need escaping.
 */
const httpieValue = (value: string): string => value.replaceAll('\\', '\\\\').replace(/^[=@]/, '\\$&');

function toHttpie(request: Request): string {
  const notes = [...request.notes];
  const parts = [`http${request.body !== null ? ` --raw ${sh(request.body)}` : ''} ${sh(request.method)} ${sh(request.url)}`];
  for (const [name, value] of request.headers) parts.push(sh(value === '' ? `${name};` : `${name}:${httpieValue(value)}`));
  if (request.body !== null && !hasHeader(request, 'content-type')) notes.push('HTTPie adds "Content-Type: application/json" to a body when none is set');
  return notes.map((note) => `# ${note}\n`).join('') + parts.join(' \\\n  ');
}

const TARGETS = ['curl', 'fetch', 'axios', 'httpie', 'json'] as const;

function render(request: Request, target: string) {
  check(request);
  const { notes, ...model } = request;
  const data = { request: model, notes };
  switch (target as (typeof TARGETS)[number]) {
    case 'curl': return { text: toCurl(request), data };
    case 'fetch': return { text: toFetch(request), data };
    case 'axios': return { text: toAxios(request), data };
    case 'httpie': return { text: toHttpie(request), data };
    case 'json': return { text: JSON.stringify(model, null, 2), data };
  }
}

export const curlConvert: Engine = {
  id: 'curl-convert',
  params: {
    input: { type: 'text', description: 'One curl command (line continuations and quoting as in a POSIX shell).', required: true },
    to: { type: 'enum', values: TARGETS, description: 'Output: fetch, axios (JavaScript), httpie, a normalised curl command, or the request as JSON.', default: 'fetch' },
  },
  run({ input, to }) {
    return render(parseCurl(input), to);
  },
};

export const httpSnippet: Engine = {
  id: 'http-snippet',
  params: {
    input: { type: 'text', description: 'The request URL (http or https).', required: true },
    target: { type: 'enum', values: ['curl', 'fetch', 'axios', 'httpie'], description: 'Client to write the request for.', required: true },
    method: { type: 'string', description: 'HTTP method. Default: POST when a body is given, otherwise GET.', default: '' },
    headers: { type: 'text', description: 'Request headers, one "Name: value" per line.', default: '' },
    body: { type: 'text', description: 'Request body, sent as given. If no Content-Type header is set, application/json is used when the body parses as JSON and text/plain otherwise.', default: '' },
  },
  run({ input, target, method, headers, body }) {
    // Spaces, control characters and the characters no URL may hold raw are percent-encoded, as the
    // WHATWG URL parser would; curl and HTTPie send what they are given, and servers reject a raw space.
    const url = (input as string).trim().replace(/[\0-\x20\x7f"<>^`|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
    if (!URL.canParse(url) || !/^https?:/i.test(url)) throw new ToolError(`"${url.slice(0, 80)}" is not an absolute http(s) URL; include the scheme, for example https://api.example.com/items`);
    const request: Request = { method: (method as string).trim(), url, headers: [], body: body === '' ? null : body, notes: [] };
    for (const line of lines(headers)) {
      const at = line.indexOf(':');
      if (at <= 0) throw new ToolError(`Header line "${line}" is not in "Name: value" form`);
      request.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    }
    request.method ||= request.body !== null ? 'POST' : 'GET';
    if (request.body !== null && !hasHeader(request, 'content-type')) {
      let type = 'text/plain';
      try {
        JSON.parse(request.body);
        type = 'application/json';
      } catch { /* not JSON */ }
      request.headers.push(['Content-Type', type]);
    }
    return render(request, target);
  },
};
