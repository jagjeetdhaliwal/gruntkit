// CSV across several files: split one into parts, stack several into one, and join two on a key.
import { zipSync } from 'fflate';
import { ToolError, type Engine, type FileData, type Param } from '../../registry.ts';
import { columnIndex, columnList, csvFileText, oneColumnWarning, pickDelimiter, readTable, resolveDelimiter, writeCsv, type Table } from './csv.ts';

const delimiterParam: Param = { type: 'string', description: 'Field separator, one character (use \\t for tab).', default: ',' };
const MAX_FILES = 2000;
const encoder = new TextEncoder();
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** CSV text as a file, ending with a line break; `bom` starts it with a byte order mark, as Excel's "CSV UTF-8" does, so Excel reads it as UTF-8. */
const csvFile = (name: string, text: string, bom = false): FileData => ({ name, type: 'text/csv', bytes: encoder.encode(`${bom ? '\uFEFF' : ''}${text.endsWith('\n') ? text : `${text}\n`}`) });
const startsWithBom = (text: string) => text.charCodeAt(0) === 0xfeff;

/** A value made safe to use in a file name. */
function safeName(value: string): string {
  const cleaned = value.trim().replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/\s+/g, ' ').replace(/^\.+/, '').slice(0, 60).trim();
  return cleaned || 'blank';
}

// ------------------------------------------------------------------ split

export const csvSplit: Engine = {
  id: 'csv-split',
  outputsFiles: true,
  params: {
    input: { type: 'text', description: 'The CSV text; the first row is the header.', required: true },
    delimiter: delimiterParam,
    by: { type: 'enum', values: ['rows', 'column'], description: 'rows: a new file every "rows" data rows. column: one file for each distinct value of "column", in order of first appearance.', default: 'rows' },
    rows: { type: 'number', description: 'For "by rows": data rows per file (the header is not counted).', default: 1000 },
    column: { type: 'string', description: 'For "by column": the name of the column whose values decide the file.', default: '' },
    header: { type: 'boolean', description: 'Repeat the header row at the top of every file.', default: true },
    name: { type: 'string', description: 'Start of each file name: "part" gives part-1.csv, part-2.csv, ... or, by column, part-<value>.csv.', default: 'part' },
    zip: { type: 'boolean', description: 'Return one ZIP archive holding the files instead of the files themselves.', default: false },
  },
  run({ input, delimiter, by, rows: perFile, column, header: repeatHeader, name, zip }) {
    const sep = resolveDelimiter(delimiter);
    const { header, rows } = readTable(input, sep);
    if (rows.length === 0) throw new ToolError('The CSV has a header but no data rows to split');
    const stem = safeName(String(name).replace(/\.csv$/i, '')) || 'part';
    const parts: { label: string; rows: string[][] }[] = [];
    if (by === 'column') {
      if (String(column).trim() === '') throw new ToolError('"column" is empty; name the column whose values decide the file');
      const index = columnIndex(header, column);
      const groups = new Map<string, string[][]>();
      for (const row of rows) {
        const key = row[index]!;
        const list = groups.get(key);
        if (list) list.push(row); else groups.set(key, [row]);
      }
      for (const [key, list] of groups) parts.push({ label: safeName(key), rows: list });
    } else {
      if (!Number.isInteger(perFile) || perFile < 1) throw new ToolError('"rows" must be a whole number, 1 or more');
      const count = Math.ceil(rows.length / perFile);
      const digits = String(count).length;
      for (let i = 0; i < count; i++) parts.push({ label: String(i + 1).padStart(digits, '0'), rows: rows.slice(i * perFile, (i + 1) * perFile) });
    }
    if (parts.length > MAX_FILES) throw new ToolError(`This would write ${parts.length} files; the limit is ${MAX_FILES}`);
    // Two values can clean up to the same file name ("a/b" and "a:b"); later ones get a number.
    const used = new Map<string, number>();
    const files = parts.map((part) => {
      let fileName = `${stem}-${part.label}.csv`;
      const seen = used.get(fileName.toLowerCase()) ?? 0;
      used.set(fileName.toLowerCase(), seen + 1);
      if (seen > 0) fileName = `${stem}-${part.label}-${seen + 1}.csv`;
      return csvFile(fileName, writeCsv(repeatHeader ? [header, ...part.rows] : part.rows, sep), startsWithBom(input));
    });
    const list = files.map((file, i) => ({ file: file.name, rows: parts[i]!.rows.length }));
    const lines = list.map((entry) => `  ${entry.file} (${plural(entry.rows, 'row')})`);
    const summary = `Split ${plural(rows.length, 'data row')} into ${plural(files.length, 'file')}${by === 'column' ? ` by "${column}"` : ''}`;
    if (zip) {
      const archive = zipSync(Object.fromEntries(files.map((file) => [file.name, file.bytes])), { mtime: new Date(1980, 0, 1) });
      const zipName = `${stem}s.zip`;
      return { text: `${summary}, packed in ${zipName}:\n${lines.join('\n')}`, data: { rows: rows.length, files: list, zip: zipName }, files: [{ name: zipName, type: 'application/zip', bytes: archive }] };
    }
    return { text: `${summary}:\n${lines.join('\n')}`, data: { rows: rows.length, files: list }, files };
  },
};

// ---------------------------------------------------------------- combine

export const csvCombine: Engine = {
  id: 'csv-combine',
  outputsFiles: true,
  params: {
    inputs: { type: 'file', multiple: true, required: true, accept: ['.csv', '.tsv', '.txt', 'text/csv'], description: 'Two or more CSV files, each with a header row, stacked in the order given.' },
    delimiter: { type: 'string', description: 'Field separator, one character (use \\t for tab), or auto to find each file\'s own from its first line. The combined file uses the first file\'s separator.', default: 'auto' },
    match: { type: 'enum', values: ['names', 'position'], description: 'names: line columns up by their header name, ignoring letter case and spaces at either end (the first file\'s spelling is kept); a column missing from a file is left empty for its rows. position: every file must have the same number of columns, and the first file\'s header is used.', default: 'names' },
    sourceColumn: { type: 'string', description: 'Name of an extra first column holding the file each row came from; empty adds none.', default: '' },
    name: { type: 'string', description: 'Name of the combined file, without .csv.', default: 'combined' },
  },
  run({ inputs, delimiter, match, sourceColumn, name }) {
    const files = inputs as FileData[];
    if (files.length < 2) throw new ToolError('Give two or more CSV files to combine');
    const remarks: string[] = [];
    let bom = false;
    let sep = '';
    const tables: (Table & { file: string })[] = files.map((file) => {
      const read = csvFileText(file, 'give CSV files (use excel-merge for workbooks, or excel-to-csv first)');
      if (read.note) remarks.push(read.note);
      bom ||= read.bom;
      const own = pickDelimiter(String(delimiter), read.text);
      sep ||= own;
      try {
        const table = readTable(read.text, own);
        // One column whose name holds another separator: the file is not split the way the others are.
        const warning = oneColumnWarning(read.text, [table.header, ...table.rows], own, file.name);
        if (warning) throw new ToolError(warning);
        return { ...table, file: file.name };
      } catch (error) {
        if (error instanceof ToolError) throw new ToolError(error.message.startsWith(file.name) ? error.message : `${file.name}: ${error.message}`);
        throw error;
      }
    });
    let header: string[];
    let place: (table: Table & { file: string }) => (row: string[]) => string[];
    const missing: { file: string; columns: string[] }[] = [];
    if (match === 'position') {
      header = [...tables[0]!.header];
      for (const table of tables) {
        if (table.header.length !== header.length) throw new ToolError(`${table.file} has ${table.header.length} columns but ${tables[0]!.file} has ${header.length}; use match "names" to line them up by header`);
      }
      place = () => (row) => row;
    } else {
      // Headers match ignoring case and spaces at either end ("Email" and " email"), as exports of the same data differ so.
      const fold = (name: string) => name.trim().toLowerCase();
      header = [];
      const folded: string[] = [];
      for (const table of tables) {
        const seen = new Set<string>();
        for (const column of table.header) {
          if (seen.has(fold(column))) throw new ToolError(`${table.file}: the column name "${column}" appears more than once; rename it first`);
          seen.add(fold(column));
          if (!folded.includes(fold(column))) { header.push(column); folded.push(fold(column)); }
        }
      }
      place = (table) => {
        const own = table.header.map(fold);
        const from = folded.map((column) => own.indexOf(column));
        const absent = header.filter((_, i) => from[i] === -1);
        if (absent.length) missing.push({ file: table.file, columns: absent });
        return (row) => from.map((at) => (at < 0 ? '' : row[at]!));
      };
    }
    const extra = String(sourceColumn);
    if (extra !== '' && header.includes(extra)) throw new ToolError(`A column named "${extra}" already exists; choose another "sourceColumn"`);
    const out: string[][] = [extra === '' ? header : [extra, ...header]];
    const counts: { file: string; rows: number }[] = [];
    for (const table of tables) {
      const map = place(table);
      for (const row of table.rows) out.push(extra === '' ? map(row) : [table.file, ...map(row)]);
      counts.push({ file: table.file, rows: table.rows.length });
    }
    const text = writeCsv(out, sep);
    const fileName = `${safeName(String(name).replace(/\.csv$/i, '')) || 'combined'}.csv`;
    for (const m of missing) remarks.push(`${m.file} has no ${m.columns.map((c) => `"${c}"`).join(', ')} column${m.columns.length === 1 ? '' : 's'}; ${m.columns.length === 1 ? 'it is' : 'they are'} left empty for its rows.`);
    return {
      text,
      data: { rows: out.length - 1, columns: out[0]!.length, files: counts, missingColumns: missing, delimiter: sep },
      files: [csvFile(fileName, text, bom)],
      ...(remarks.length ? { note: remarks.join(' ') } : {}),
    };
  },
};

// ------------------------------------------------------------------- join

const JOINS = ['inner', 'left', 'right', 'outer'] as const;

export const csvJoin: Engine = {
  id: 'csv-join',
  params: {
    left: { type: 'text', description: 'The first CSV (with a header row): its rows and columns come first.', required: true },
    right: { type: 'text', description: 'The second CSV (with a header row), whose columns are added to the matching rows.', required: true },
    on: { type: 'string', description: 'The key column, or several separated by commas, as named in the first CSV.', required: true },
    rightOn: { type: 'string', description: 'The key column(s) as named in the second CSV, when the names differ; empty uses "on".', default: '' },
    type: { type: 'enum', values: JOINS, description: 'inner: only rows whose key is in both. left: every row of the first CSV, with empty fields where nothing matched (like VLOOKUP). right: every row of the second. outer: every row of both.', default: 'left' },
    ignoreCase: { type: 'boolean', description: 'Match keys without regard to upper and lower case.', default: false },
    trim: { type: 'boolean', description: 'Ignore spaces at either end of a key when matching.', default: true },
    delimiter: delimiterParam,
  },
  run({ left, right, on, rightOn, type, ignoreCase, trim, delimiter }) {
    const sep = resolveDelimiter(delimiter);
    const a = readTable(left, sep);
    const b = readTable(right, sep);
    const aKeys = columnList(a.header, on);
    const bKeys = columnList(b.header, rightOn === '' ? on : rightOn);
    if (aKeys.length !== bKeys.length) throw new ToolError(`"on" names ${aKeys.length} columns but "rightOn" names ${bKeys.length}; give the same number`);
    if (aKeys.length === 0) throw new ToolError('"on" is empty; name the key column');
    const keyOf = (row: string[], keys: number[]) => JSON.stringify(keys.map((i) => {
      let value = row[i]!;
      if (trim) value = value.trim();
      return ignoreCase ? value.toLowerCase() : value;
    }));
    // A missing key means "unknown", not "the same": as in SQL, rows whose key cells are all empty match nothing.
    const noKey = (row: string[], keys: number[]) => keys.every((i) => row[i]!.trim() === '');
    // The second CSV's key columns are not repeated; its other columns follow, renamed if they clash.
    const bExtra = b.header.map((_, i) => i).filter((i) => !bKeys.includes(i));
    const names = new Set(a.header);
    const extraNames = bExtra.map((i) => {
      let candidate = b.header[i]!;
      if (names.has(candidate)) {
        candidate = `${b.header[i]}_right`;
        for (let n = 2; names.has(candidate); n++) candidate = `${b.header[i]}_right${n}`;
      }
      names.add(candidate);
      return candidate;
    });
    const index = new Map<string, number[]>();
    b.rows.forEach((row, r) => {
      if (noKey(row, bKeys)) return;
      const key = keyOf(row, bKeys);
      const list = index.get(key);
      if (list) list.push(r); else index.set(key, [r]);
    });
    const used = new Set<number>();
    const out: string[][] = [[...a.header, ...extraNames]];
    const empty = bExtra.map(() => '');
    let matched = 0, leftOnly = 0, repeated = 0;
    const emptyLeft = a.rows.filter((row) => noKey(row, aKeys)).length;
    const emptyRight = b.rows.filter((row) => noKey(row, bKeys)).length;
    for (const row of a.rows) {
      const hits = noKey(row, aKeys) ? undefined : index.get(keyOf(row, aKeys));
      if (hits) {
        matched++;
        if (hits.length > 1) repeated++;
        for (const r of hits) {
          used.add(r);
          out.push([...row, ...bExtra.map((i) => b.rows[r]![i]!)]);
        }
      } else {
        leftOnly++;
        if (type === 'left' || type === 'outer') out.push([...row, ...empty]);
      }
    }
    let rightOnly = 0;
    b.rows.forEach((row, r) => {
      if (used.has(r)) return;
      rightOnly++;
      if (type !== 'right' && type !== 'outer') return;
      // A row only in the second CSV keeps its key in the first CSV's key columns.
      const filled = a.header.map(() => '');
      aKeys.forEach((at, k) => { filled[at] = row[bKeys[k]!]!; });
      out.push([...filled, ...bExtra.map((i) => row[i]!)]);
    });
    const note = repeated ? `${plural(repeated, 'row')} of the first CSV matched more than one row of the second and appear once per match` : '';
    // The counts a VLOOKUP user needs, shown above the CSV.
    const summary = [
      `${plural(out.length - 1, 'row')} (${type} join): ${matched} of ${plural(a.rows.length, 'row')} of the first CSV matched`,
      leftOnly ? `${leftOnly} had no match in the second${type === 'inner' || type === 'right' ? ' and were left out' : ''}` : '',
      rightOnly ? `${plural(rightOnly, 'row')} of the second matched nothing${type === 'left' || type === 'inner' ? ' and were left out' : ''}` : '',
      note,
      emptyLeft || emptyRight ? `rows with an empty key match nothing (${[emptyLeft ? `${emptyLeft} in the first CSV` : '', emptyRight ? `${emptyRight} in the second` : ''].filter(Boolean).join(', ')})` : '',
    ].filter(Boolean).join('; ');
    return {
      text: writeCsv(out, sep),
      data: { type, rows: out.length - 1, columns: out[0]!.length, matched, unmatchedLeft: leftOnly, unmatchedRight: rightOnly, multipleMatches: repeated, emptyKeys: { left: emptyLeft, right: emptyRight }, note },
      note: `${summary}.`,
    };
  },
};
