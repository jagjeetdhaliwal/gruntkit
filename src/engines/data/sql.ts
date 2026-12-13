import { ToolError, type Engine, type Param } from '../../registry.ts';
import { isObject, parseJson } from './json-tools.ts';
import { readTable, resolveDelimiter } from './csv.ts';

const dialects = ['standard', 'mysql', 'sqlserver'] as const;
type Dialect = (typeof dialects)[number];

const dialectParam: Param = {
  type: 'enum', values: dialects, default: 'standard',
  description: 'Quoting rules. standard (ANSI, PostgreSQL, SQLite): "name" and \'text\' with quotes doubled. mysql (also MariaDB, default sql_mode): `name`, and backslashes in text doubled. sqlserver: [name] and N\'text\'.',
};

function identifier(name: string, dialect: Dialect, quote: boolean): string {
  if (name === '') throw new ToolError('A table or column name is empty');
  if (name.includes('\0')) throw new ToolError('Names cannot contain a NUL character');
  if (!quote) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new ToolError(`"${name}" cannot be written without quotes; turn quoteIdentifiers on or rename it`);
    return name;
  }
  if (dialect === 'mysql') return `\`${name.replaceAll('`', '``')}\``;
  if (dialect === 'sqlserver') return `[${name.replaceAll(']', ']]')}]`;
  return `"${name.replaceAll('"', '""')}"`;
}

function stringLiteral(text: string, dialect: Dialect): string {
  if (text.includes('\0')) throw new ToolError('A value contains a NUL character, which a SQL text literal cannot carry');
  const doubled = text.replaceAll("'", "''");
  if (dialect === 'mysql') return `'${doubled.replaceAll('\\', '\\\\')}'`;
  return `${dialect === 'sqlserver' ? 'N' : ''}'${doubled}'`;
}

/** A decimal that every dialect reads as the same number it shows. */
const NUMERIC = /^-?(0|[1-9]\d*)(\.\d+)?$/;

function jsonLiteral(value: unknown, dialect: Dialect): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return dialect === 'sqlserver' ? (value ? '1' : '0') : value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ToolError('A number is too large to represent');
    return String(value);
  }
  return stringLiteral(typeof value === 'string' ? value : JSON.stringify(value), dialect);
}

export const sqlInsert: Engine = {
  id: 'sql-insert',
  params: {
    input: { type: 'text', description: 'The rows: CSV with a header row, or a JSON array of objects.', required: true },
    from: { type: 'enum', values: ['csv', 'json'], description: 'Input format.', required: true },
    table: { type: 'string', description: 'Target table name. A dot separates schema and table (public.users).', required: true },
    dialect: dialectParam,
    delimiter: { type: 'string', description: 'CSV field separator, one character (use \\t for tab).', default: ',' },
    detectNumbers: { type: 'boolean', description: 'Write CSV values that are plain decimals with no leading zeros (12, -3.5) as numbers; everything else is text.', default: true },
    emptyAsNull: { type: 'boolean', description: 'Write empty CSV fields as NULL instead of an empty string.', default: true },
    rowsPerStatement: { type: 'number', description: 'Rows per INSERT statement, 1 to 1000. Above 1, rows are grouped into multi-row VALUES lists.', default: 1 },
    quoteIdentifiers: { type: 'boolean', description: 'Quote table and column names. Quoted names are matched exactly, including letter case.', default: true },
  },
  run({ input, from, table, dialect, delimiter, detectNumbers, emptyAsNull, rowsPerStatement, quoteIdentifiers }) {
    if (!Number.isInteger(rowsPerStatement) || rowsPerStatement < 1 || rowsPerStatement > 1000) throw new ToolError('rowsPerStatement must be a whole number from 1 to 1000');
    let columns: string[];
    let rows: string[][];
    if (from === 'csv') {
      const parsed = readTable(input, resolveDelimiter(delimiter));
      columns = parsed.header;
      rows = parsed.rows.map((row) => row.map((value) => {
        if (value === '' && emptyAsNull) return 'NULL';
        return detectNumbers && NUMERIC.test(value) ? value : stringLiteral(value, dialect);
      }));
    } else {
      if (!/^\s*[[{]/.test(input) && /^[^\n]*[,;\t][^\n]*\n/.test(input)) throw new ToolError('The input looks like CSV, not JSON; give a JSON array of objects, or use csv-to-sql for CSV');
      const parsed = parseJson(input);
      const records = isObject(parsed) ? [parsed] : parsed;
      if (!Array.isArray(records) || records.some((item) => !isObject(item))) throw new ToolError('Expected a JSON array of objects (or one object)');
      const list = records as Record<string, unknown>[];
      columns = [...new Set(list.flatMap((record) => Object.keys(record)))];
      rows = list.map((record) => columns.map((column) => jsonLiteral(Object.hasOwn(record, column) ? record[column] : null, dialect)));
    }
    if (rows.length === 0) throw new ToolError('There are no data rows to insert');
    if (columns.length === 0) throw new ToolError('There are no columns');
    const repeated = columns.find((column, i) => columns.indexOf(column) < i);
    if (repeated !== undefined) throw new ToolError(`Column "${repeated}" appears more than once`);
    const target = table.split('.').map((part: string) => identifier(part.trim(), dialect, quoteIdentifiers)).join('.');
    const head = `INSERT INTO ${target} (${columns.map((column) => identifier(column, dialect, quoteIdentifiers)).join(', ')}) VALUES`;
    const statements: string[] = [];
    for (let i = 0; i < rows.length; i += rowsPerStatement) {
      const group = rows.slice(i, i + rowsPerStatement).map((row) => `(${row.join(', ')})`);
      statements.push(rowsPerStatement === 1 ? `${head} ${group[0]};` : `${head}\n  ${group.join(',\n  ')};`);
    }
    return { text: statements.join('\n'), data: { rows: rows.length, columns, statements: statements.length } };
  },
};

export const sqlInClause: Engine = {
  id: 'sql-in-clause',
  params: {
    input: { type: 'text', description: 'The values, one per line. Surrounding spaces and blank lines are ignored.', required: true },
    column: { type: 'string', description: 'Column expression to put before IN, written out exactly as given. Empty returns only the IN (...) part.', default: '' },
    type: { type: 'enum', values: ['auto', 'text', 'number'], description: 'auto writes numbers only when every value is a plain decimal with no leading zeros; otherwise every value is quoted text.', default: 'auto' },
    unique: { type: 'boolean', description: 'Drop repeated values, keeping the first.', default: true },
    negate: { type: 'boolean', description: 'Produce NOT IN.', default: false },
    dialect: dialectParam,
  },
  run({ input, column, type, unique, negate, dialect }) {
    let values: string[] = input.split(/\r\n|\r|\n/).map((line: string) => line.trim()).filter(Boolean);
    if (unique) values = [...new Set(values)];
    if (values.length === 0) throw new ToolError('Give at least one value, one per line');
    const bad = values.find((value) => !NUMERIC.test(value));
    if (type === 'number' && bad !== undefined) throw new ToolError(`"${bad}" is not a plain decimal number; use type text or auto`);
    const asNumbers = type === 'number' || (type === 'auto' && bad === undefined);
    const list = values.map((value) => (asNumbers ? value : stringLiteral(value, dialect))).join(', ');
    const clause = `${negate ? 'NOT IN' : 'IN'} (${list})`;
    return { text: column.trim() === '' ? clause : `${column.trim()} ${clause}`, data: { count: values.length, type: asNumbers ? 'number' : 'text' } };
  },
};
