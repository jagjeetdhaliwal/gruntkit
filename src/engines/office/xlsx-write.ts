// Writing a plain .xlsx workbook: cell values and number formats, nothing else. The package holds
// the parts Excel, LibreOffice, Numbers and Google Sheets need, and no more.
import { zipSync, strToU8 } from 'fflate';
import { BUILTIN_FORMATS } from './numfmt.ts';
import { columnName } from './xlsx.ts';

export type OutValue = number | string | boolean;
export interface OutCell {
  value: OutValue;
  /** "error" writes an error value such as #N/A; anything else follows the value's own type. */
  kind?: 'error';
  /** A number format code such as "0.00%" or "yyyy-mm-dd". */
  format?: string;
}
export interface OutSheet { name: string; rows: (OutCell | undefined)[][] }

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Escape text for XML; characters XML cannot hold are written as _xHHHH_, as Excel does. */
export function xmlText(text: string): string {
  return text
    .replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, (ch) => `_x${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const BUILTIN_IDS = new Map(Object.entries(BUILTIN_FORMATS).map(([id, code]) => [code, Number(id)]));

/** Make sheet names valid and unique: at most 31 characters, none of : \ / ? * [ ], unique in any case. */
export function sheetNames(wanted: string[]): string[] {
  const taken = new Set<string>();
  return wanted.map((raw) => {
    const base = (raw.replace(/[:\\/?*[\]]/g, '_').replace(/^'+|'+$/g, '').trim() || 'Sheet').slice(0, 31);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    taken.add(name.toLowerCase());
    return name;
  });
}

export function writeXlsx(sheets: OutSheet[]): Uint8Array {
  const names = sheetNames(sheets.map((sheet) => sheet.name));
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const formatIds = new Map<string, number>();
  const styleOf = new Map<number, number>();
  const xfs: number[] = [0];
  let nextCustom = 164;
  const styleFor = (format: string | undefined): number => {
    if (!format || format === 'General') return 0;
    let id = BUILTIN_IDS.get(format) ?? formatIds.get(format);
    // Built-ins 14 and 22 are read here with a year-first code; a code written out is always custom.
    if (id === 14 || id === 22) id = formatIds.get(format);
    if (id === undefined) { id = nextCustom++; formatIds.set(format, id); }
    let style = styleOf.get(id);
    if (style === undefined) { style = xfs.length; xfs.push(id); styleOf.set(id, style); }
    return style;
  };

  const sheetXml = (sheet: OutSheet): string => {
    let body = '';
    let widest = 0;
    sheet.rows.forEach((row, r) => {
      let cells = '';
      row.forEach((cell, c) => {
        if (!cell || cell.value === '') return;
        const ref = `${columnName(c)}${r + 1}`;
        const style = styleFor(cell.format);
        const s = style ? ` s="${style}"` : '';
        const { value } = cell;
        if (cell.kind === 'error') cells += `<c r="${ref}"${s} t="e"><v>${xmlText(String(value))}</v></c>`;
        else if (typeof value === 'number') cells += Number.isFinite(value) ? `<c r="${ref}"${s}><v>${value}</v></c>` : '';
        else if (typeof value === 'boolean') cells += `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
        else {
          let index = stringIndex.get(value);
          if (index === undefined) { index = strings.length; strings.push(value); stringIndex.set(value, index); }
          cells += `<c r="${ref}"${s} t="s"><v>${index}</v></c>`;
        }
        widest = Math.max(widest, c + 1);
      });
      if (cells) body += `<row r="${r + 1}">${cells}</row>`;
    });
    const dimension = widest && sheet.rows.length ? `<dimension ref="A1:${columnName(widest - 1)}${sheet.rows.length}"/>` : '<dimension ref="A1"/>';
    return `${XML_HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${dimension}<sheetData>${body}</sheetData></worksheet>`;
  };

  const files: Record<string, Uint8Array> = {};
  sheets.forEach((sheet, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet)); });
  const numFmts = [...formatIds].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xmlText(code)}"/>`).join('');
  files['xl/styles.xml'] = strToU8(`${XML_HEAD}<styleSheet xmlns="${MAIN}">`
    + (numFmts ? `<numFmts count="${formatIds.size}">${numFmts}</numFmts>` : '')
    + '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>'
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0"${id ? ' applyNumberFormat="1"' : ''}/>`).join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  files['xl/sharedStrings.xml'] = strToU8(`${XML_HEAD}<sst xmlns="${MAIN}" count="${strings.length}" uniqueCount="${strings.length}">`
    + strings.map((text) => `<si><t${/^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : ''}>${xmlText(text)}</t></si>`).join('') + '</sst>');
  files['xl/workbook.xml'] = strToU8(`${XML_HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>`
    + names.map((name, i) => `<sheet name="${xmlText(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>');
  const n = sheets.length;
  files['xl/_rels/workbook.xml.rels'] = strToU8(`${XML_HEAD}<Relationships xmlns="${PKG_REL}">`
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${n + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  files['_rels/.rels'] = strToU8(`${XML_HEAD}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const SML = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  files['[Content_Types].xml'] = strToU8(`${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/xl/workbook.xml" ContentType="${SML}.sheet.main+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SML}.worksheet+xml"/>`).join('')
    + `<Override PartName="/xl/styles.xml" ContentType="${SML}.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${SML}.sharedStrings+xml"/></Types>`);
  // [Content_Types].xml first, as some readers expect; fixed dates so the same input gives the same bytes.
  const ordered: Record<string, Uint8Array> = { '[Content_Types].xml': files['[Content_Types].xml']! };
  for (const [path, bytes] of Object.entries(files)) if (path !== '[Content_Types].xml') ordered[path] = bytes;
  return zipSync(ordered, { level: 6, mtime: new Date(1980, 0, 1) });
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
