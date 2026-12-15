import { ToolError, type Engine } from '../../registry.ts';
import { readTable, resolveDelimiter, writeCsv } from '../data/csv.ts';
import { isObject, parseJson } from '../data/json-tools.ts';
import { assertJsonDepth } from '../json-deep.ts';
import { assertExactNumbers } from '../json-number.ts';
import { jsonWithBigints } from '../payloads/bytes.ts';
import { ExactNumber } from '../json-number.ts';
import { parseYaml, toYaml } from '../data/yaml.ts';
import { findRecords, xmlRecord } from '../office/sheet-tools.ts';
import { parseXml as parseLooseXml } from '../office/xml.ts';
import { isQName, readXml, toXmlName } from '../data/xml.ts';
import {
  envForm, escapeProperty, flattenToPairs, json5ToJson, jsonToXml, nestPairs, parseEnv, parseIni, parsePlist,
  parseProperties, shellQuote, toIni, toPlist, xmlToJson,
} from './formats.ts';
import { parseToml, toToml } from './toml.ts';

const json = (value: unknown, indent: number) => jsonWithBigints(value, Math.min(10, Math.max(0, Math.trunc(indent))));

/**
 * The tree as plain JSON data. A TOML integer beyond Number.MAX_SAFE_INTEGER is a BigInt, which
 * JSON.stringify cannot write: it becomes raw JSON digits where JSON.rawJSON exists, else a string.
 * A TOML float with no fraction (an ExactNumber "3.0") is written as 3.0 the same way, else as 3.
 */
function plainData(value: unknown): unknown {
  const raw = (JSON as unknown as { rawJSON?: (text: string) => unknown }).rawJSON;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'bigint') return raw ? raw(v.toString()) : v.toString();
    if (v instanceof ExactNumber) return raw ? raw(v.text) : Number(v.text);
    if (Array.isArray(v)) return v.map(walk);
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, item]) => [k, walk(item)]));
    return v;
  };
  return walk(value);
}
const indentParam = { type: 'number' as const, description: 'Spaces per indent level in JSON output (0 for one line).', default: 2 };

/** Read structured text in one of the tree formats. */
function readTree(input: string, from: string): unknown {
  if (!String(input).trim()) throw new ToolError('"input" is empty');
  const value = from === 'toml' ? parseToml(input) : from === 'yaml' ? parseYaml(input, { anchors: true }) : parseJson(input);
  // The writers walk the tree recursively; refuse what would overflow the call stack.
  assertJsonDepth(value, `The ${from === 'toml' ? 'TOML' : from === 'yaml' ? 'YAML' : 'JSON'}`);
  return value;
}

function writeTree(value: unknown, to: string, indent: number): string {
  if (to === 'toml') return toToml(value);
  if (to === 'yaml') return toYaml(value);
  return json(plainData(value), indent);
}

export const tomlConvert: Engine = {
  id: 'toml-convert',
  params: {
    input: { type: 'text', description: 'The document to convert.', required: true },
    from: { type: 'enum', values: ['toml', 'json', 'yaml'], default: 'toml', description: 'Format of the input.' },
    to: { type: 'enum', values: ['json', 'toml', 'yaml'], default: 'json', description: 'Format to write.' },
    indent: indentParam,
  },
  run({ input, from, to, indent }) {
    if (from === to) throw new ToolError('"from" and "to" are the same format');
    const value = readTree(input, from);
    return { text: writeTree(value, to, indent), data: plainData(value) };
  },
};

export const iniConvert: Engine = {
  id: 'ini-convert',
  params: {
    input: { type: 'text', description: 'The INI file (or JSON, when converting the other way).', required: true },
    direction: { type: 'enum', values: ['to-json', 'from-json'], default: 'to-json', description: 'to-json reads INI; from-json writes INI from a JSON object of sections.' },
    types: { type: 'boolean', default: false, description: 'Read true/false/yes/no/on/off as booleans and plain decimals as numbers; off keeps every value a string.' },
    indent: indentParam,
  },
  run({ input, direction, types, indent }) {
    if (direction === 'from-json') return { text: toIni(parseJson(input)) };
    const { value, warnings } = parseIni(input, { types });
    return { text: json(value, indent) + (warnings.length ? `\n\nWarnings:\n${warnings.map((w) => `- ${w}`).join('\n')}` : ''), data: { value, warnings } };
  },
};

export const propertiesConvert: Engine = {
  id: 'properties-convert',
  params: {
    input: { type: 'text', description: 'The .properties file (or YAML / JSON, when converting the other way).', required: true },
    direction: { type: 'enum', values: ['to-yaml', 'to-json', 'from-yaml'], default: 'to-yaml', description: 'to-yaml and to-json read .properties; from-yaml writes .properties from YAML or JSON.' },
  },
  run({ input, direction }) {
    if (direction === 'from-yaml') {
      const pairs = flattenToPairs(parseYaml(input));
      return { text: pairs.map(([k, v]) => `${escapeProperty(k, true)}=${escapeProperty(v, false)}`).join('\n'), data: { keys: pairs.length } };
    }
    const pairs = parseProperties(input);
    const value = nestPairs(pairs);
    return { text: direction === 'to-json' ? json(value, 2) : toYaml(value), data: { keys: pairs.length } };
  },
};

export const plistConvert: Engine = {
  id: 'plist-convert',
  params: {
    input: { type: 'text', description: 'An XML property list (or JSON, when converting the other way).', required: true },
    direction: { type: 'enum', values: ['to-json', 'from-json'], default: 'to-json', description: 'to-json reads a plist; from-json writes one.' },
    indent: indentParam,
  },
  run({ input, direction, indent }) {
    if (direction === 'from-json') return { text: toPlist(parseJson(input)) };
    const value = parsePlist(input.trim());
    return { text: json(value, indent), data: value };
  },
};

export const json5Convert: Engine = {
  id: 'json5-convert',
  params: {
    input: { type: 'text', description: 'JSON5 or JSON with comments (JSONC), such as tsconfig.json or VS Code settings.', required: true },
    indent: indentParam,
  },
  run({ input, indent }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    return { text: json5ToJson(input, Math.min(10, Math.max(0, Math.trunc(indent)))) };
  },
};

/** A number kept as the digits it was written with, for one JavaScript cannot hold exactly (a 64-bit ID). */
class RawNumber { readonly text: string; constructor(text: string) { this.text = text; } }

/** Whether JSON.parse hands revivers the source text of each value (recent engines do). */
const SOURCE_TEXT = (() => {
  let seen = false;
  JSON.parse('1', (_key, value, context?: { source?: string }) => { seen = context?.source === '1'; return value; });
  return seen;
})();

/**
 * Parse JSON keeping every number exact: one that would lose digits stays as its original text. Log files
 * carry Snowflake-style IDs (12345678901234567890), and one such line should not fail a whole file.
 */
function parseExact(text: string, label = 'JSON'): unknown {
  if (!SOURCE_TEXT) return parseJson(text, label);
  try {
    return JSON.parse(text, (_key, value, context?: { source?: string }) => {
      if (typeof value !== 'number' || context?.source === undefined) return value;
      try { assertExactNumbers(context.source); return value; } catch { return new RawNumber(context.source); }
    });
  } catch {
    return parseJson(text, label); // the same refusal, with its line and column
  }
}

/**
 * JSON text of a value from parseExact, with kept numbers written as they came. `source` is the text it was
 * read from: the placeholder for a kept number is made so it cannot match a string in it.
 */
function stringifyExact(value: unknown, indent: number, source: string): string {
  let tag = 'raw';
  while (source.includes(tag)) tag += '_';
  const raws: string[] = [];
  const text = JSON.stringify(value, (_key, item) => (item instanceof RawNumber ? `\u0000${tag}${raws.push(item.text) - 1}\u0000` : item), Math.min(10, Math.max(0, Math.trunc(indent))));
  return raws.length ? text.replace(new RegExp(`"\\\\u0000${tag}(\\d+)\\\\u0000"`, 'g'), (_, i: string) => raws[Number(i)]!) : text;
}

export const jsonLines: Engine = {
  id: 'json-lines',
  params: {
    input: { type: 'text', description: 'JSON Lines (one JSON value per line), or a JSON array when converting the other way.', required: true },
    direction: { type: 'enum', values: ['to-json', 'from-json'], default: 'to-json', description: 'to-json gathers the lines into one array; from-json writes each array item on its own line.' },
    indent: indentParam,
  },
  run({ input, direction, indent }) {
    if (direction === 'from-json') {
      const value = parseExact(input);
      let list: unknown[];
      let note: string | undefined;
      if (Array.isArray(value)) list = value;
      else if (isObject(value)) {
        // An API response wraps its list ({"data": [...], "meta": {}}): with one array member, that is the list.
        const arrays = Object.entries(value).filter(([, v]) => Array.isArray(v));
        if (arrays.length === 1) { list = arrays[0]![1] as unknown[]; note = `Wrote the items of "${arrays[0]![0]}", the object's one array.`; }
        else if (arrays.length === 0) { list = [value]; note = 'A single object is one line.'; }
        else throw new ToolError(`The JSON is an object with ${arrays.length} arrays (${arrays.map(([k]) => `"${k}"`).join(', ')}); give the array whose items become lines`);
      } else throw new ToolError('The JSON must be an array; each item becomes one line');
      return { text: list.map((item) => stringifyExact(item, 0, input)).join('\n'), data: { lines: list.length, ...(note ? { note } : {}) }, ...(note ? { note } : {}) };
    }
    const items: unknown[] = [];
    // A byte order mark (as Windows editors write) is not part of line 1.
    String(input).replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      try {
        items.push(parseExact(line));
      } catch (error) {
        const pretty = /^\s*[[{]\s*$/.test(line) ? '. Each value must be on a single line; this looks like pretty-printed JSON (use JSON Formatter to minify it first)' : '';
        throw new ToolError(`Line ${i + 1}: ${(error as Error).message}${pretty}`);
      }
    });
    return { text: stringifyExact(items, indent, input), data: { lines: items.length } };
  },
};

export const envConvert: Engine = {
  id: 'env-convert',
  params: {
    input: { type: 'text', description: 'A .env file (or a JSON object of names and values, with from set to json).', required: true },
    from: { type: 'enum', values: ['env', 'json'], default: 'env', description: 'Format of the input.' },
    to: { type: 'enum', values: ['json', 'yaml', 'compose', 'docker-run', 'env'], default: 'json', description: 'json or yaml: an object of names and values. compose: an environment: block for docker-compose.yml. docker-run: -e flags. env: a .env file.' },
  },
  run({ input, from, to }) {
    let pairs: [string, string][];
    const literal = new Map<string, boolean>();
    if (from === 'json') {
      const value = parseJson(input);
      if (!isObject(value)) throw new ToolError('The JSON must be an object of names and values');
      pairs = Object.entries(value).map(([k, v]) => {
        if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k)) throw new ToolError(`"${k}" is not a valid variable name`);
        if (typeof v === 'object' && v !== null) throw new ToolError(`"${k}" holds an object or array; .env values are plain text`);
        return [k, v === null ? '' : String(v)];
      });
    } else pairs = parseEnv(input, literal);
    const seen = new Set<string>();
    const dupes = [...new Set(pairs.filter(([k]) => (seen.has(k) ? true : (seen.add(k), false))).map(([k]) => k))];
    const object = Object.fromEntries(pairs);
    const notes: string[] = [];
    let text: string;
    if (to === 'json') text = json(object, 2);
    else if (to === 'yaml') text = toYaml(object);
    else if (to === 'compose') {
      // Compose fills in $VAR and ${VAR} in its files; a value that was literal in the .env keeps its $ as $$.
      const kept = Object.fromEntries(Object.entries(object).map(([k, v]) => [k, literal.get(k) ? v.replace(/\$/g, () => '$$') : v]));
      text = `environment:\n${toYaml(kept).split('\n').map((l) => `  ${l}`).join('\n')}`;
      const escaped = Object.keys(object).filter((k) => literal.get(k) && object[k]!.includes('$'));
      if (escaped.length) notes.push(`$ is written as $$ in ${escaped.join(', ')}, whose quotes in the .env kept it literal; other $ references are left for Compose to fill in.`);
    } else if (to === 'docker-run') text = Object.entries(object).map(([k, v]) => `-e ${shellQuote(`${k}=${v}`)}`).join(' \\\n');
    else {
      const forms = Object.entries(object).map(([k, v]) => [k, v, envForm(k, v)] as const);
      text = forms.map(([, , f]) => f.line).join('\n');
      const ticked = forms.filter(([, , f]) => f.exact && f.line.endsWith('`')).map(([k]) => k);
      if (ticked.length) notes.push(`${ticked.join(', ')} ${ticked.length === 1 ? 'is' : 'are'} in backticks, which the Node dotenv package reads as written; other readers, such as python-dotenv, do not take backticks.`);
      const inexact = forms.filter(([, , f]) => !f.exact).map(([k]) => k);
      if (inexact.length) notes.push(`${inexact.join(', ')} ${inexact.length === 1 ? 'holds' : 'hold'} a backtick, a quote and a " or \\ together, which no .env quoting keeps exactly: written with \\ escapes in double quotes, which Docker Compose reads back but the dotenv package does not.`);
      // Only single quotes stop Docker Compose and dotenv-expand reading $NAME as a variable.
      const expands = forms.filter(([k, v, f]) => v.includes('$') && f.line[k.length + 1] !== "'").map(([k]) => k);
      if (expands.length) notes.push(`${expands.join(', ')} ${expands.length === 1 ? 'holds' : 'hold'} a $ but cannot go in single quotes, so Docker Compose and dotenv-expand would read $NAME in ${expands.length === 1 ? 'it' : 'them'} as a variable; the dotenv package alone keeps the text.`);
    }
    if (pairs.length === 0) text = to === 'json' ? '{}' : '';
    if (dupes.length) notes.push(`Set more than once, the last value kept: ${dupes.join(', ')}.`);
    const note = notes.length ? notes.join(' ') : undefined;
    return { text, data: { variables: Object.keys(object).length, duplicates: dupes }, ...(note ? { note } : {}) };
  },
};

const xmlOptions = {
  attributePrefix: { type: 'string' as const, description: 'Prefix that marks attribute keys.', default: '@' },
  textKey: { type: 'string' as const, description: 'Key for the text of an element that also has attributes or children.', default: '#text' },
};

export const xmlJson: Engine = {
  id: 'xml-json',
  params: {
    input: { type: 'text', description: 'The XML document, or JSON when converting the other way.', required: true },
    direction: { type: 'enum', values: ['to-json', 'from-json'], default: 'to-json', description: 'to-json reads XML; from-json writes XML.' },
    ...xmlOptions,
    rootName: { type: 'string', description: 'For from-json: wrap the JSON in an element with this name. Empty: the JSON must be an object with one key, the root.', default: '' },
    indent: indentParam,
  },
  run({ input, direction, attributePrefix, textKey, rootName, indent }) {
    if (!input.trim()) throw new ToolError('"input" is empty');
    if (direction === 'from-json') {
      return { text: jsonToXml(parseJson(input), { attributePrefix, textKey, rootName: rootName.trim(), indent: Math.min(10, Math.max(0, Math.trunc(indent))) }) };
    }
    const mixed: string[] = [];
    const value = xmlToJson(input, { attributePrefix, textKey, mixed });
    // Mixed content (<p>Some <b>bold</b> text</p>) has no faithful JSON form here: say so rather than flatten it silently.
    const names = [...new Set(mixed)];
    const note = mixed.length ? `${mixed.length} element${mixed.length === 1 ? '' : 's'} (${names.slice(0, 3).map((n) => `<${n}>`).join(', ')}${names.length > 3 ? ', …' : ''}) ${mixed.length === 1 ? 'mixes' : 'mix'} text with child elements; the text pieces are joined in "${textKey}", so the order of words around the children is lost.` : undefined;
    return { text: json(value, indent), data: value, ...(note ? { note } : {}) };
  },
};

export const xmlCsv: Engine = {
  id: 'xml-csv',
  params: {
    input: { type: 'text', description: 'The XML document, or CSV when converting the other way.', required: true },
    direction: { type: 'enum', values: ['to-csv', 'from-csv'], default: 'to-csv', description: 'to-csv flattens repeating XML elements into rows; from-csv writes each CSV row as an element.' },
    records: { type: 'string', description: 'to-csv: the element that is one row (empty finds the element that repeats most). from-csv: the name of each row element.', default: '' },
    rootName: { type: 'string', description: 'from-csv: the name of the root element.', default: 'rows' },
    delimiter: { type: 'string', description: 'CSV field separator (\\t for tab).', default: ',' },
  },
  run({ input, direction, records, rootName, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    if (!input.trim()) throw new ToolError('"input" is empty');
    if (direction === 'from-csv') {
      const { header, rows } = readTable(input, sep);
      // Spreadsheet headers are often blank, repeated or reserved: name them so every column is kept, and say how.
      const renamed: string[] = [];
      const used = new Set<string>();
      const names = header.map((name, i) => {
        let clean = toXmlName(name.trim()) || `column_${i + 1}`;
        if (/^xml/i.test(clean)) clean = `_${clean}`;
        const base = clean;
        for (let n = 2; used.has(clean); n++) clean = `${base}_${n}`;
        used.add(clean);
        if (clean !== name.trim() && !(name.trim() !== '' && toXmlName(name.trim()) === clean)) renamed.push(`column ${i + 1} ${name.trim() ? `"${name.trim()}"` : '(no header)'} → ${clean}`);
        return clean;
      });
      const row = records.trim() || 'row';
      for (const [label, value] of [['records', row], ['rootName', rootName.trim() || 'rows']]) {
        if (!isQName(value!) || /^xml/i.test(value!)) throw new ToolError(`"${value}" cannot be an XML element name (it must start with a letter or _, not "xml"); change "${label}"`);
      }
      const value = { [rootName.trim() || 'rows']: { [row]: rows.map((cells) => Object.fromEntries(names.map((n, i) => [n, cells[i]]))) } };
      // An empty table still gets its root element.
      const text = rows.length ? jsonToXml(value, { attributePrefix: '', textKey: '#text', rootName: '', indent: 2 }) : `<?xml version="1.0" encoding="UTF-8"?>\n<${rootName.trim() || 'rows'}/>`;
      const note = renamed.length ? `Renamed ${renamed.length} column${renamed.length === 1 ? '' : 's'} to make XML names: ${renamed.join('; ')}.` : undefined;
      return { text, data: { rows: rows.length, ...(renamed.length ? { renamed } : {}) }, ...(note ? { note } : {}) };
    }
    readXml(input); // reports malformed XML with its line and column
    const list = findRecords(parseLooseXml(input.trim()), records.trim());
    if (list.length === 0) throw new ToolError(records ? `No element named "${records}" in the XML` : 'The XML has no repeating elements to make rows from');
    const flat = list.map(xmlRecord);
    const columns: string[] = [];
    for (const map of flat) for (const key of map.keys()) if (!columns.includes(key)) columns.push(key);
    const text = writeCsv([columns, ...flat.map((map) => columns.map((c) => String(map.get(c) ?? '')))], sep);
    return { text, data: { rows: flat.length, columns } };
  },
};
