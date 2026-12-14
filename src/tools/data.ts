import { defineTool, type Tool } from '../registry.ts';
import { csvAnalyze, csvClean, csvConvert, csvDuplicates, csvMergeColumns, csvSortFilter, csvSplitColumn, csvValidate } from '../engines/data/csv.ts';
import { jsonToCode } from '../engines/data/json-code.ts';
import { jsonSchema, jsonToTypescript } from '../engines/data/json-infer.ts';
import { jsonPath } from '../engines/data/json-path.ts';
import { jqFilter } from '../engines/data/jq.ts';
import { jsonDiff, jsonFlatten, jsonString } from '../engines/data/json-tools.ts';
import { mockData } from '../engines/data/mock.ts';
import { sqlInClause, sqlInsert } from '../engines/data/sql.ts';
import { sqlQuery } from '../engines/data/sql-query.ts';
import { percentile, statistics } from '../engines/data/stats.ts';
import { xml } from '../engines/data/xml.ts';
import { yaml } from '../engines/data/yaml.ts';
import { xlsxToData } from '../engines/office/xlsx-data.ts';

const INFER = 'Array elements are merged into one type, keys missing from some elements become optional, null makes a field nullable, and values of mixed kinds fall back to';

/** One tool per language, all printing the shape json-to-typescript infers. */
const codeTools = (): Tool[] => [
  ['go', 'Go', `Infer Go structs with json tags from a sample JSON document, in a file starting with package main, one struct per object shape, with Go-style names (UserID, HTMLURL). ${INFER} any; optional and nullable fields become pointers, optional ones with omitempty, and integers beyond 64 bits *big.Int.`, ['golang', 'struct', 'json tags']],
  ['rust', 'Rust', `Infer Rust structs deriving serde Serialize and Deserialize from a sample JSON document, with snake_case fields renamed back to the JSON keys. ${INFER} serde_json::Value; optional and nullable fields become Option, and integers beyond 64 bits i128, u128 or serde_json::Number.`, ['serde', 'struct', 'derive']],
  ['python', 'Python', `Infer Python dataclasses from a sample JSON document, children before parents and fields with a default last, each with from_dict() and to_dict() that use the original JSON keys. ${INFER} Any; optional and nullable fields become Optional.`, ['dataclass', 'type hints', 'typing']],
  ['pydantic', 'Pydantic', `Infer Pydantic models (BaseModel) from a sample JSON document; a key that is not a valid Python name gets Field(alias=...), with populate_by_name so field names work too. ${INFER} Any; optional and nullable fields become Optional.`, ['basemodel', 'python', 'validation', 'fastapi']],
  ['java', 'Java', `Infer Java records from a sample JSON document, in one file with the root record public; renamed fields get Jackson @JsonProperty. ${INFER} Object; optional and nullable numbers are boxed, and integers beyond 64 bits become BigInteger.`, ['record', 'pojo', 'jackson', 'class']],
  ['kotlin', 'Kotlin', `Infer Kotlin data classes for kotlinx.serialization from a sample JSON document, with @SerialName where the field name differs from the key. ${INFER} JsonElement; optional fields default to null and are left out on the way back unless keepNulls is set; integers beyond 64 bits become BigInteger with a serializer.`, ['data class', 'kotlinx', 'android', 'serialization']],
  ['csharp', 'C#', `Infer C# classes for System.Text.Json from a sample JSON document: PascalCase properties, each with [JsonPropertyName]. ${INFER} object; optional and nullable values get a question mark, optional ones are left out on the way back unless keepNulls is set, and integers beyond 64 bits become BigInteger with a converter.`, ['c sharp', 'dotnet', 'class', 'poco']],
  ['swift', 'Swift', `Infer Swift Codable structs from a sample JSON document, with CodingKeys where a property name differs from its key. ${INFER} a JSONValue enum the output includes; optional and nullable values become optionals, and integers beyond 64 bits JSONBigInt, which keeps every digit, with decode and encode helpers.`, ['codable', 'struct', 'ios']],
  ['dart', 'Dart', `Infer Dart classes with fromJson and toJson from a sample JSON document, ready for Flutter without code generation. ${INFER} dynamic; optional and nullable fields become nullable, and integers beyond 64 bits BigInt, with jsonDecodeExact and jsonEncodeExact to read and write every digit.`, ['flutter', 'class', 'fromjson', 'model']],
  ['zod', 'Zod', `Infer Zod schemas and their TypeScript types from a sample JSON document, children before parents. Array elements are merged into one schema, keys missing from some elements become .optional(), null adds .nullable(), mixed values become z.union, and integers beyond Number.MAX_SAFE_INTEGER bigint, with parseJson and stringifyJson to read and write every digit.`, ['schema', 'typescript', 'validation', 'z.object']],
  ['php', 'PHP', `Infer PHP 8 classes with promoted constructor properties and a fromArray() factory from a sample JSON document. ${INFER} mixed; optional and nullable values become nullable, and integers beyond 64 bits numeric strings, read with JSON_BIGINT_AS_STRING and written back as bare numbers by a generated toJson().`, ['class', 'php 8', 'dto', 'json_decode']],
].map(([language, label, description, keywords]) =>
  defineTool(jsonToCode, { id: `json-to-${language}`, name: `JSON to ${label}`, category: 'developer',
    // keepNulls changes only the Kotlin and C# output, so the other tools do not offer it.
    preset: language === 'kotlin' || language === 'csharp' ? { language } : { language, keepNulls: false }, description: description as string, keywords: ['types', 'codegen', 'model', ...(keywords as string[])] }));

export const dataTools: Tool[] = [
  // CSV
  defineTool(csvConvert, { id: 'csv-delimiter-converter', name: 'CSV Delimiter Converter', category: 'data',
    description: 'Rewrite delimited text with another field separator (or the same one, to normalise it), quoting fields per RFC 4180 only where needed; returns the converted text.',
    keywords: ['separator', 'semicolon', 'pipe', 'normalize', 'format', 'requote'] }),
  defineTool(csvConvert, { id: 'tsv-to-csv', name: 'TSV to CSV', category: 'data', preset: { delimiter: '\t', outputDelimiter: ',' },
    description: 'Convert tab-separated text to comma-separated CSV, quoting fields that contain commas, quotes or line breaks; returns the CSV.',
    keywords: ['tab', 'convert', 'spreadsheet'] }),
  defineTool(csvConvert, { id: 'csv-to-tsv', name: 'CSV to TSV', category: 'data', preset: { delimiter: ',', outputDelimiter: '\t', quoting: 'rfc4180' },
    description: 'Convert comma-separated CSV to tab-separated text; a field that itself contains a tab, quote or line break is double-quoted as in RFC 4180.',
    keywords: ['tab', 'convert', 'spreadsheet'] }),
  defineTool(csvValidate, { id: 'csv-validator', name: 'CSV Validator', category: 'data',
    description: 'Check CSV against RFC 4180: unclosed or misplaced quotes and rows whose field count differs from the header are errors; blank lines and empty or repeated header names are warnings. Returns valid/invalid with each issue and its row or line.',
    keywords: ['lint', 'check', 'rfc 4180', 'malformed'] }),
  defineTool(csvAnalyze, { id: 'csv-analyzer', name: 'CSV Analyzer', category: 'data',
    description: 'Profile each CSV column: inferred type (integer, number, boolean, string, empty), missing count and percent (empty cells and markers such as NA, N/A and null), distinct count, min/max/mean for numbers or length range for text, plus row and duplicate-row totals.',
    keywords: ['profile', 'summary', 'missing values', 'nulls', 'columns', 'describe'] }),
  defineTool(csvClean, { id: 'csv-cleaner', name: 'CSV Cleaner', category: 'data',
    description: 'Clean a CSV: trim whitespace around fields, drop fully empty rows, and optionally drop empty columns and duplicate rows; returns the cleaned CSV and counts of what was removed.',
    keywords: ['trim', 'tidy', 'empty rows', 'dedupe'] }),
  defineTool(csvDuplicates, { id: 'csv-duplicates', name: 'CSV Duplicate Rows', category: 'data',
    description: 'Find rows that repeat, comparing whole rows or chosen columns (spaces around values are ignored unless trim is off); returns a report of each duplicate group with row numbers, or the CSV with duplicates removed, or only the duplicated rows.',
    keywords: ['dedupe', 'unique', 'repeated', 'distinct'] }),
  defineTool(csvSplitColumn, { id: 'csv-split-column', name: 'CSV Split Column', category: 'data',
    description: 'Split one CSV column into several on a separator, padding short rows with empty fields; a run of spaces counts as one space unless repeats is keep. Returns the CSV with the new columns in place of the original.',
    keywords: ['separate', 'text to columns', 'explode'] }),
  defineTool(csvMergeColumns, { id: 'csv-merge-columns', name: 'CSV Merge Columns', category: 'data',
    description: 'Join two or more CSV columns into one with a separator; returns the CSV with the merged column where the leftmost source column was.',
    keywords: ['concatenate', 'combine', 'join'] }),
  defineTool(csvSortFilter, { id: 'csv-sort-filter', name: 'CSV Sort and Filter', category: 'data',
    description: 'Keep the CSV rows where a column passes a test (equals, contains, gt, empty, ...) and/or sort rows by a column, numerically or as text; returns the resulting CSV. The filter runs before the sort, and the sort is stable.',
    keywords: ['order', 'where', 'query', 'select rows'] }),

  // JSON
  defineTool(jsonFlatten, { id: 'json-flatten', name: 'JSON Flatten', category: 'developer', preset: { op: 'flatten' },
    paramDescriptions: { input: 'A JSON object or array to flatten.' },
    description: 'Flatten nested JSON into one object whose keys are paths such as a.b[0] or a["odd key"]; empty objects and arrays are kept as values, so JSON Unflatten restores the original exactly.',
    keywords: ['dot notation', 'paths', 'nested', 'keys'] }),
  defineTool(jsonFlatten, { id: 'json-unflatten', name: 'JSON Unflatten', category: 'developer', preset: { op: 'unflatten' },
    paramDescriptions: { input: 'A JSON object whose keys are paths, such as {"a.b[0]": 1}.' },
    description: 'Rebuild nested JSON from an object whose keys are paths such as a.b[0], tags.0 or a["odd.key"]. Between dots any characters but . and [ make a key (headers.content-type, user name); a segment of digits without a leading zero is an array index; a key holding a dot, or made of digits, goes in quotes and brackets. Conflicting paths and arrays with missing indexes are errors.',
    keywords: ['dot notation', 'paths', 'nested', 'expand'] }),
  defineTool(jsonString, { id: 'json-escape', name: 'JSON Escape', category: 'developer', preset: { op: 'escape' },
    paramDescriptions: { input: 'The text to escape.' },
    description: 'Escape text for use inside a JSON string (quotes, backslashes, line breaks, control characters); returns the escaped body or, with Quotes ticked, a full quoted literal.',
    keywords: ['stringify', 'string literal', 'backslash'] }),
  defineTool(jsonString, { id: 'json-unescape', name: 'JSON Unescape', category: 'developer', preset: { op: 'unescape', quotes: false },
    paramDescriptions: { input: 'The escaped text: the body of a JSON string, or the whole literal with its quotes.' },
    description: 'Decode the body of a JSON string (with or without its surrounding quotes) back to the original text, resolving \\n, \\", \\uXXXX and the other JSON escapes; a raw quote, line break or bad escape is named with its line and column.',
    keywords: ['unstringify', 'string literal', 'decode'] }),
  defineTool(jqFilter, { id: 'jq-filter', name: 'jq Filter for JSON', category: 'developer',
    description: 'Run a jq filter over JSON with jq 1.8 itself (compiled to WebAssembly), with -r, -c, -s, -n and -S, and variables; select, map, reshape and count JSON on your device.',
    keywords: ['jq', 'jq online', 'jq filter', 'jq query', 'json query', 'select', 'map', 'json lines', 'jq -r'] }),
  defineTool(jsonPath, { id: 'json-path', name: 'JSONPath Query', category: 'developer',
    description: 'Run an RFC 9535 JSONPath query (names, indexes, wildcards, slices, unions, recursive descent ..) and return a JSON array of the matched values, or with Show paths, an object from each match\'s normalized path to its value. Filter expressions ?() are not supported; the jq Filter for JSON tool does those.',
    keywords: ['jsonpath', 'query', 'extract', 'select', 'jq'] }),
  defineTool(jsonToTypescript, { id: 'json-to-typescript', name: 'JSON to TypeScript', category: 'developer',
    description: 'Infer TypeScript interfaces from a sample JSON document: array elements are merged into one type, keys missing from some elements become optional, mixed values become unions, and integers beyond Number.MAX_SAFE_INTEGER bigint, with a note on reading them exactly; returns the declarations. Type names are PascalCase (billing_address gives BillingAddress), and one that would hide a built-in type such as Date or Error is numbered (Date2), with a note.',
    keywords: ['types', 'interface', 'typings', 'codegen'] }),
  ...codeTools(),
  defineTool(jsonSchema, { id: 'json-schema', name: 'JSON Schema Generator', category: 'data',
    description: 'Infer a JSON Schema (draft 2020-12) from a sample JSON document: types, properties, required (keys present in every sample object) and array items; returns the schema.',
    keywords: ['schema', 'infer', 'validate', 'draft 2020-12'] }),
  defineTool(jsonDiff, { id: 'json-diff', name: 'JSON Diff', category: 'data',
    description: 'Compare two JSON documents by structure, ignoring key order and formatting, with arrays compared index by index; returns one line per difference (+ added, - removed, ~ changed) with its path, or "identical".',
    keywords: ['compare', 'changes', 'structural', 'semantic'] }),

  // YAML and XML
  defineTool(yaml, { id: 'yaml-to-json', name: 'YAML to JSON', category: 'developer', preset: { mode: 'to-json' },
    paramDescriptions: { input: 'The YAML to convert. Several documents separated by --- lines become a JSON array; anchors, aliases and merge keys (<<) are expanded. Tags (!) and quoted strings over several lines are not supported.' },
    description: 'Convert YAML to JSON using the YAML 1.2 core schema (so yes/no/on/off stay strings), keeping keys in their written order and long integer IDs digit for digit. Handles block and flow collections, quoted and plain scalars (plain ones also over several lines), | and > blocks, comments, anchors, aliases and merge keys; several documents become a JSON array. Tags and quoted strings over several lines are rejected with an error.',
    keywords: ['yml', 'convert', 'config', 'parse'] }),
  defineTool(yaml, { id: 'json-to-yaml', name: 'JSON to YAML', category: 'developer', preset: { mode: 'from-json' },
    paramDescriptions: { input: 'The JSON document to convert.' },
    description: 'Convert JSON to block-style YAML with 2-space indentation, keeping keys in their written order and long integer IDs digit for digit; strings are double-quoted whenever a plain scalar could be misread (numbers, booleans, special characters), so the result parses back to the same data. A key repeated in one object is an error.',
    keywords: ['yml', 'convert', 'config'] }),
  defineTool(yaml, { id: 'yaml-formatter', name: 'YAML Formatter', category: 'developer', preset: { mode: 'format' },
    paramDescriptions: { input: 'The YAML to format; several documents separated by --- lines stay separate.' },
    description: 'Re-emit YAML in a normalised block style with 2-space indentation and consistent quoting, keeping key order and writing multi-line text as | blocks. Comments are dropped, anchors and aliases are written out in full, and the same YAML subset as yaml-to-json applies (no tags).',
    keywords: ['yml', 'beautify', 'normalize', 'lint'] }),
  defineTool(xml, { id: 'xml-formatter', name: 'XML Formatter', category: 'developer', preset: { mode: 'format' },
    description: 'Indent an XML document after checking it is well-formed. Only whitespace between child elements is changed; elements containing text (mixed content), CDATA and xml:space="preserve" subtrees are copied through untouched.',
    keywords: ['beautify', 'pretty print', 'indent'] }),
  defineTool(xml, { id: 'xml-validator', name: 'XML Validator', category: 'developer', preset: { mode: 'validate', indent: 2 },
    description: 'Check that an XML 1.0 document is well-formed (tag nesting, attributes, references, comments, single root) and report the first error with line and column. Namespace bindings and DTD validity are not checked; a DOCTYPE with an internal subset is rejected as unsupported.',
    keywords: ['well-formed', 'lint', 'check', 'syntax'] }),

  // SQL
  defineTool(sqlQuery, { id: 'sql-query', name: 'Run SQL on CSV or SQLite', category: 'data',
    description: 'Run SQLite queries over CSV you paste, CSV files, .sql scripts or a SQLite database file, in memory on your device, and get the rows as a table, CSV or JSON.',
    keywords: ['sql on csv', 'query csv with sql', 'sqlite online', 'run sql', 'sql query', 'group by', 'join csv files', 'sql.js'] }),
  defineTool(sqlInsert, { id: 'csv-to-sql', name: 'CSV to SQL INSERT', category: 'developer', preset: { from: 'csv' },
    paramDescriptions: { input: 'The rows as CSV, with a header row of column names.' },
    description: 'Turn CSV rows into SQL INSERT statements for a table, using the header as column names; plain decimals become numbers, empty fields NULL, and everything else safely quoted text for the chosen dialect.',
    keywords: ['insert', 'import', 'seed', 'generate'] }),
  defineTool(sqlInsert, { id: 'json-to-sql', name: 'JSON to SQL INSERT', category: 'developer', preset: { from: 'json', delimiter: ',', detectNumbers: false, emptyAsNull: false },
    paramDescriptions: { input: 'The rows as a JSON array of objects (or one object). For CSV, use csv-to-sql.' },
    description: 'Turn a JSON array of objects into SQL INSERT statements for a table; columns are the union of keys, missing keys and null become NULL, numbers and booleans stay literals, nested values are stored as JSON text, and long integer IDs keep every digit.',
    keywords: ['insert', 'import', 'seed', 'generate'] }),
  defineTool(sqlInClause, { id: 'sql-in-clause', name: 'SQL IN Clause', category: 'developer',
    description: 'Turn a list of values (one per line, or a single comma-separated line) into a SQL IN (...) clause, as numbers when every value is numeric and as safely quoted text otherwise; returns the clause.',
    keywords: ['where', 'list', 'quote', 'ids'] }),

  // Mock data
  defineTool(mockData, { id: 'mock-data-generator', name: 'Mock Data Generator', category: 'developer',
    description: 'Generate random test records as JSON or CSV from a field list such as "id:id; name:full-name; age:int(18,65)"; names are fictional and email addresses use reserved example domains.',
    keywords: ['fake', 'random', 'fixtures', 'seed', 'test data', 'dummy'] }),

  // Statistics
  defineTool(statistics, { id: 'statistics-calculator', name: 'Statistics Calculator', category: 'data',
    description: 'Summarise a list of numbers: count, sum, mean, median, mode, min, max, range, quartiles (linear interpolation, as Excel QUARTILE.INC), IQR, outliers beyond Tukey\'s 1.5 × IQR fences, and both population (divide by n) and sample (divide by n-1) variance and standard deviation. Results are rounded to 12 significant digits.',
    keywords: ['mean', 'median', 'standard deviation', 'variance', 'average', 'stddev', 'quartile', 'outliers'] }),
  defineTool(percentile, { id: 'percentile-calculator', name: 'Percentile Calculator', category: 'data',
    description: 'Find the p-th percentile of a list of numbers by linear interpolation (Excel PERCENTILE.INC by default; PERCENTILE.EXC and nearest-rank also available); returns the value rounded to 12 significant digits.',
    keywords: ['quantile', 'p95', 'p99', 'median', 'rank'] }),

  // Spreadsheets
  defineTool(xlsxToData, { id: 'excel-to-csv', name: 'Excel to CSV', category: 'data', preset: { output: 'csv', headerRow: true },
    description: 'Turn one sheet of an Excel workbook (.xlsx, or .xls and .ods too) into CSV, from its first to its last used cell: the values stored in the cells (numbers in full, dates and times in date-formatted cells as ISO 8601, TRUE and FALSE), or with "values" set to formatted, the text Excel shows. Fields with the delimiter, quotes or line breaks are quoted (RFC 4180). Formulas are never recalculated: their stored results are used, and one without a stored result is left empty. Merged cells keep their value in the first cell. Returns the CSV as text and as a file.',
    keywords: ['xlsx to csv', 'excel', 'spreadsheet to csv', 'export sheet', 'convert excel', 'workbook'] }),
  defineTool(xlsxToData, { id: 'excel-to-json', name: 'Excel to JSON', category: 'data', preset: { output: 'json', delimiter: ',' },
    description: 'Turn one sheet of an Excel workbook (.xlsx, or .xls and .ods too) into JSON: an array of objects keyed by the first used row (a blank or repeated header gets its column letter), or an array of arrays with "headerRow" off. Numbers stay numbers, booleans booleans, empty cells null, and date-formatted cells become ISO 8601 text; "values" set to formatted gives the text Excel shows instead. Formulas are never recalculated: their stored results are used. Returns the JSON as text and as a file.',
    keywords: ['xlsx to json', 'excel', 'spreadsheet to json', 'sheet to json', 'convert excel', 'workbook'] }),
];
