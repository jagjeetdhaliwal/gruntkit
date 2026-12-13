import { ToolError, type Engine } from '../../registry.ts';
import { readTable, resolveDelimiter, writeCsv } from '../data/csv.ts';
import { isObject, parseJson } from '../data/json-tools.ts';
import { assertJsonDepth } from '../json-deep.ts';
import { jsonWithBigints } from '../payloads/bytes.ts';
import { parseYaml, toYaml } from '../data/yaml.ts';
import { findRecords, xmlRecord } from '../office/sheet-tools.ts';
import { parseXml as parseLooseXml } from '../office/xml.ts';
import { isQName, readXml, toXmlName } from '../data/xml.ts';
import {
  envLine, escapeProperty, flattenToPairs, json5ToJson, jsonToXml, nestPairs, parseEnv, parseIni, parsePlist,
  parseProperties, shellQuote, toIni, toPlist, xmlToJson,
} from './formats.ts';
import { parseToml, toToml } from './toml.ts';

const json = (value: unknown, indent: number) => jsonWithBigints(value, Math.min(10, Math.max(0, Math.trunc(indent))));

/**
 * The tree as plain JSON data. A TOML integer beyond Number.MAX_SAFE_INTEGER is a BigInt, which
 * JSON.stringify cannot write: it becomes raw JSON digits where JSON.rawJSON exists, else a string.
 */
function plainData(value: unknown): unknown {
  const raw = (JSON as unknown as { rawJSON?: (text: string) => unknown }).rawJSON;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'bigint') return raw ? raw(v.toString()) : v.toString();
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
  const value = from === 'toml' ? parseToml(input) : from === 'yaml' ? parseYaml(input) : parseJson(input);
  // The writers walk the tree recursively; refuse what would overflow the call stack.
  assertJsonDepth(value, `The ${from === 'toml' ? 'TOML' : from === 'yaml' ? 'YAML' : 'JSON'}`);
  return value;
}

function writeTree(value: unknown, to: string, indent: number): string {
  if (to === 'toml') return toToml(value);
  if (to === 'yaml') return toYaml(value);
  return json(value, indent);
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

export const jsonLines: Engine = {
  id: 'json-lines',
  params: {
    input: { type: 'text', description: 'JSON Lines (one JSON value per line), or a JSON array when converting the other way.', required: true },
    direction: { type: 'enum', values: ['to-json', 'from-json'], default: 'to-json', description: 'to-json gathers the lines into one array; from-json writes each array item on its own line.' },
    indent: indentParam,
  },
  run({ input, direction, indent }) {
    if (direction === 'from-json') {
      const value = parseJson(input);
      if (!Array.isArray(value)) throw new ToolError('The JSON must be an array; each item becomes one line');
      return { text: value.map((item) => JSON.stringify(item)).join('\n'), data: { lines: value.length } };
    }
    const items: unknown[] = [];
    // A byte order mark (as Windows editors write) is not part of line 1.
    String(input).replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      try {
        items.push(parseJson(line));
      } catch (error) {
        throw new ToolError(`Line ${i + 1}: ${(error as Error).message}`);
      }
    });
    return { text: json(items, indent), data: { lines: items.length } };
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
    if (from === 'json') {
      const value = parseJson(input);
      if (!isObject(value)) throw new ToolError('The JSON must be an object of names and values');
      pairs = Object.entries(value).map(([k, v]) => {
        if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k)) throw new ToolError(`"${k}" is not a valid variable name`);
        if (typeof v === 'object' && v !== null) throw new ToolError(`"${k}" holds an object or array; .env values are plain text`);
        return [k, v === null ? '' : String(v)];
      });
    } else pairs = parseEnv(input);
    const seen = new Set<string>();
    const dupes = pairs.filter(([k]) => (seen.has(k) ? true : (seen.add(k), false))).map(([k]) => k);
    const object = Object.fromEntries(pairs);
    let text: string;
    if (to === 'json') text = json(object, 2);
    else if (to === 'yaml') text = toYaml(object);
    else if (to === 'compose') text = `environment:\n${toYaml(object).split('\n').map((l) => `  ${l}`).join('\n')}`;
    else if (to === 'docker-run') text = Object.entries(object).map(([k, v]) => `-e ${shellQuote(`${k}=${v}`)}`).join(' \\\n');
    else text = Object.entries(object).map(([k, v]) => envLine(k, v)).join('\n');
    if (pairs.length === 0) text = to === 'json' ? '{}' : '';
    return { text: text + (dupes.length ? `\n\nNote: set more than once, the last value kept: ${[...new Set(dupes)].join(', ')}` : ''), data: { variables: Object.keys(object).length, duplicates: [...new Set(dupes)] } };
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
    const value = xmlToJson(input, { attributePrefix, textKey });
    return { text: json(value, indent), data: value };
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
      const names = header.map((name) => {
        const clean = toXmlName(name.trim());
        if (!clean) throw new ToolError('A column has an empty name; give every column a header');
        return clean;
      });
      const row = records.trim() || 'row';
      for (const [label, value] of [['records', row], ['rootName', rootName.trim() || 'rows']]) {
        if (!isQName(value!) || /^xml/i.test(value!)) throw new ToolError(`"${value}" cannot be an XML element name (it must start with a letter or _, not "xml"); change "${label}"`);
      }
      const value = { [rootName.trim() || 'rows']: { [row]: rows.map((cells) => Object.fromEntries(names.map((n, i) => [n, cells[i]]))) } };
      if (new Set(names).size !== names.length) throw new ToolError('Two columns map to the same element name; rename one');
      // An empty table still gets its root element.
      const text = rows.length ? jsonToXml(value, { attributePrefix: '', textKey: '#text', rootName: '', indent: 2 }) : `<?xml version="1.0" encoding="UTF-8"?>\n<${rootName.trim() || 'rows'}/>`;
      return { text, data: { rows: rows.length } };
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
