import { defineTool, type Tool } from '../registry.ts';
import { hclConvert } from '../engines/config/hcl.ts';
import { envConvert, iniConvert, json5Convert, jsonLines, plistConvert, propertiesConvert, tomlConvert, xmlCsv, xmlJson } from '../engines/config/engines.ts';

const TOML_READ = 'Every TOML 1.0 value is read, including multi-line strings, inline tables, dotted keys and [[arrays of tables]]; dates and times become strings as written, and a key or table defined twice is an error.';
const TOML_WRITE = 'Plain keys come first, then [tables] and [[arrays of tables]]. JSON and YAML do not tell 1.0 from 1, so whole numbers are written as integers; null has no TOML form and is an error.';

export const configFormatsTools: Tool[] = [
  // TOML
  defineTool(tomlConvert, { id: 'toml-to-json', name: 'TOML to JSON', category: 'developer', preset: { from: 'toml', to: 'json' },
    description: `Convert TOML, such as Cargo.toml or pyproject.toml, to JSON. ${TOML_READ}`,
    keywords: ['cargo.toml', 'pyproject', 'config', 'convert', 'parse'] }),
  defineTool(tomlConvert, { id: 'json-to-toml', name: 'JSON to TOML', category: 'developer', preset: { from: 'json', to: 'toml', indent: 2 },
    description: `Convert a JSON object to TOML. ${TOML_WRITE}`,
    keywords: ['cargo.toml', 'pyproject', 'config', 'convert'] }),
  defineTool(tomlConvert, { id: 'yaml-to-toml', name: 'YAML to TOML', category: 'developer', preset: { from: 'yaml', to: 'toml', indent: 2 },
    description: `Convert a YAML document to TOML, reading YAML with the same rules as yaml-to-json (one document only). ${TOML_WRITE}`,
    keywords: ['yml', 'config', 'convert'] }),
  defineTool(tomlConvert, { id: 'toml-to-yaml', name: 'TOML to YAML', category: 'developer', preset: { from: 'toml', to: 'yaml', indent: 2 },
    description: `Convert TOML to block-style YAML. ${TOML_READ}`,
    keywords: ['yml', 'config', 'convert'] }),

  // INI, .properties, plist
  defineTool(iniConvert, { id: 'ini-to-json', name: 'INI to JSON', category: 'developer', preset: { direction: 'to-json' },
    description: 'Convert an INI file to JSON: each [section] becomes an object, keys before the first section stay at the top, ; and # start comments, and quoted values are unquoted. Values stay strings unless types is on; a repeated key keeps its last value and is listed as a warning.',
    keywords: ['config', 'php.ini', 'desktop file', 'settings', 'convert'] }),
  defineTool(iniConvert, { id: 'json-to-ini', name: 'JSON to INI', category: 'developer', preset: { direction: 'from-json', types: false, indent: 2 },
    description: 'Convert a JSON object to an INI file: plain values become key = value lines at the top, and each nested object a [section]. Values with spaces at the ends, ; # or quotes are double-quoted; arrays and deeper nesting are errors.',
    keywords: ['config', 'settings', 'convert'] }),
  defineTool(propertiesConvert, { id: 'properties-to-yaml', name: '.properties to YAML', category: 'developer', preset: { direction: 'to-yaml' },
    description: 'Convert a Java .properties file to nested YAML, as for Spring application.yml: dotted keys become nesting and key[0] becomes a list. Escapes, \\u codes and continued lines are read as Java does; every value stays a string.',
    keywords: ['spring', 'application.properties', 'application.yml', 'java', 'config'] }),
  defineTool(propertiesConvert, { id: 'yaml-to-properties', name: 'YAML to .properties', category: 'developer', preset: { direction: 'from-yaml' },
    description: 'Flatten YAML (or JSON) into a Java .properties file: nesting becomes dotted keys and list items key[0], key[1]; characters outside printable ASCII are written as \\u escapes.',
    keywords: ['spring', 'application.properties', 'application.yml', 'java', 'config'] }),
  defineTool(plistConvert, { id: 'plist-to-json', name: 'Plist to JSON', category: 'developer', preset: { direction: 'to-json' },
    description: 'Convert an XML property list (Info.plist, a .mobileconfig, macOS preferences) to JSON: dict, array, string, integer, real, true and false map across; date and data stay text. Binary plists must be converted to XML first.',
    keywords: ['info.plist', 'ios', 'macos', 'apple', 'property list'] }),
  defineTool(plistConvert, { id: 'json-to-plist', name: 'JSON to Plist', category: 'developer', preset: { direction: 'from-json', indent: 2 },
    description: 'Convert JSON to an XML property list with the Apple DTD header: objects become dict, whole numbers integer, other numbers real; null has no plist form and is an error.',
    keywords: ['info.plist', 'ios', 'macos', 'apple', 'property list'] }),

  // JSON variants
  defineTool(json5Convert, { id: 'json5-to-json', name: 'JSON5 / JSONC to JSON', category: 'developer',
    description: 'Turn JSON5 or JSON with comments (tsconfig.json, VS Code settings) into strict JSON: comments and trailing commas go, single quotes and bare keys are quoted, and hex numbers become decimal exactly. Infinity and NaN are errors.',
    keywords: ['jsonc', 'strip comments', 'trailing comma', 'tsconfig', 'json with comments'] }),
  defineTool(jsonLines, { id: 'jsonl-to-json', name: 'JSON Lines to JSON', category: 'data', preset: { direction: 'to-json' },
    paramDescriptions: { input: 'JSON Lines: one JSON value per line.' },
    description: 'Gather JSON Lines (NDJSON: one JSON value per line, as in logs and datasets) into one JSON array; blank lines are skipped, and a bad line is reported by number.',
    keywords: ['ndjson', 'jsonl', 'logs', 'dataset', 'newline delimited'] }),
  defineTool(jsonLines, { id: 'json-to-jsonl', name: 'JSON to JSON Lines', category: 'data', preset: { direction: 'from-json', indent: 0 },
    paramDescriptions: { input: 'A JSON array; each item becomes one line.' },
    description: 'Write each item of a JSON array as one compact line of JSON Lines (NDJSON), ready for bulk imports and fine-tuning datasets.',
    keywords: ['ndjson', 'jsonl', 'dataset', 'bulk import', 'newline delimited'] }),
  defineTool(envConvert, { id: 'env-to-json', name: '.env to JSON', category: 'developer', preset: { from: 'env' },
    description: 'Read a .env file as dotenv does (export prefixes, comments, single, double and multi-line quoted values) and write it as JSON, YAML, a docker-compose environment: block or docker run -e flags. ${VAR} references are left as written.',
    keywords: ['dotenv', 'environment variables', 'docker', 'compose', 'config'] }),
  defineTool(envConvert, { id: 'json-to-env', name: 'JSON to .env', category: 'developer', preset: { from: 'json', to: 'env' },
    paramDescriptions: { input: 'A JSON object of names and values, such as {"PORT": 8080, "DEBUG": true}.' },
    description: 'Write a JSON object of names and values as a .env file, quoting only values that need it; nested objects and arrays are errors.',
    keywords: ['dotenv', 'environment variables', 'config'] }),

  // XML
  defineTool(xmlJson, { id: 'xml-to-json', name: 'XML to JSON', category: 'data', preset: { direction: 'to-json', rootName: '' },
    paramDescriptions: { input: 'The XML document.' },
    description: 'Convert XML to JSON after checking it is well-formed: attributes become "@name" keys, repeated child elements arrays, and an element with only text a string; text stays text. Comments and processing instructions are dropped.',
    keywords: ['feed', 'rss', 'convert', 'parse', 'soap'] }),
  defineTool(xmlJson, { id: 'json-to-xml', name: 'JSON to XML', category: 'data', preset: { direction: 'from-json' },
    paramDescriptions: { input: 'The JSON to convert.', rootName: 'Wrap the JSON in an element with this name. Empty: the JSON must be an object with one key, the root.' },
    description: 'Convert JSON to XML: keys become elements, arrays repeat their element, "@name" keys become attributes and "#text" the text; special characters are escaped. A key that is not a valid XML name is an error.',
    keywords: ['legacy api', 'soap', 'convert', 'serialize'] }),
  defineTool(xmlCsv, { id: 'xml-to-csv', name: 'XML to CSV', category: 'data', preset: { direction: 'to-csv', rootName: 'rows' },
    paramDescriptions: { input: 'The XML document.', records: 'The element that is one row; empty finds the one that repeats most.' },
    description: 'Flatten XML records into CSV: the element that repeats most is one row (or the one you name), with a column for each attribute (@name) and child element ("a.b" when nested); repeated values are joined with "; ".',
    keywords: ['flatten', 'export', 'feed', 'spreadsheet', 'table'] }),
  defineTool(xmlCsv, { id: 'csv-to-xml', name: 'CSV to XML', category: 'data', preset: { direction: 'from-csv' },
    paramDescriptions: { input: 'The CSV, with a header row.', records: 'Name of the element for each row (empty: row).', rootName: 'Name of the root element.' },
    description: 'Turn CSV into XML: one element per row (named by records, "row" by default) holding one child element per column, named from the header; text is escaped.',
    keywords: ['import', 'convert', 'spreadsheet', 'table'] }),
  defineTool(hclConvert, { id: 'hcl-to-json', name: 'HCL to JSON', category: 'developer',
    description: 'Convert HCL, such as a Terraform .tf or .tfvars file, to JSON in Terraform\'s JSON syntax: blocks nest by type and labels, literals become JSON values, and references, function calls and other expressions become "${...}" strings.',
    keywords: ['terraform', 'tfvars', 'hashicorp', '.tf', 'convert'] }),
];
