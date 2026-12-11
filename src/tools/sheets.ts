import { defineTool, type Tool } from '../registry.ts';
import { chartMaker } from '../engines/data/chart.ts';
import { csvCombine, csvJoin, csvSplit } from '../engines/data/csv-files.ts';
import { csvToVcf, vcfToCsv } from '../engines/data/vcard.ts';
import { excelMerge } from '../engines/office/xlsx-merge.ts';

// Spreadsheets across files, contacts and charts.
export const sheetsTools: Tool[] = [
  defineTool(csvSplit, { id: 'csv-split', name: 'CSV Splitter', category: 'data',
    description: 'Split a CSV into several files: every N data rows, or one file per distinct value of a column. The header row is repeated in each file by default. Returns the files, or one ZIP holding them.',
    keywords: ['split csv', 'break up csv', 'chunk', 'row limit', 'split by column', 'csv into multiple files'] }),
  defineTool(csvCombine, { id: 'csv-combine', name: 'CSV Combine', category: 'data',
    description: 'Stack two or more CSV files into one, lining columns up by header name (a column missing from a file is left empty for its rows) or by position; can add a column naming the file each row came from. Returns the combined CSV as text and as a file.',
    keywords: ['merge csv', 'append csv', 'concatenate csv', 'stack', 'union', 'combine exports'] }),
  defineTool(csvJoin, { id: 'csv-join', name: 'CSV Join', category: 'data',
    description: 'Join two CSVs on one or more key columns, as a database join or a VLOOKUP: inner, left (every row of the first, with empty fields where nothing matched), right or outer. A key matching several rows gives one row per match; clashing column names from the second CSV get "_right". Returns the joined CSV with match counts.',
    keywords: ['vlookup', 'merge on key', 'lookup', 'join tables', 'match rows', 'left join', 'xlookup'] }),
  defineTool(vcfToCsv, { id: 'vcf-to-csv', name: 'VCF to CSV', category: 'data',
    description: 'Turn a .vcf contacts file (vCard 2.1, 3.0 or 4.0, with folded lines, quoted-printable names and any character set) into CSV, one row per contact, with column headings Google Contacts or Outlook import, or a simple layout. Several phone numbers, emails and addresses keep their Home, Work or Mobile labels; photos are left out.',
    keywords: ['vcard to csv', 'contacts to csv', 'contacts to excel', 'export contacts', 'iphone contacts', 'android contacts', 'vcf'] }),
  defineTool(csvToVcf, { id: 'csv-to-vcf', name: 'CSV to VCF', category: 'data',
    description: 'Turn a CSV of contacts into a .vcf file that phones and address books import (vCard 3.0, 4.0 or 2.1). Google and Outlook export headings are recognised, as are plain ones such as Name, Email, Phone, Mobile, Company and Address; unknown columns are listed and left out.',
    keywords: ['csv to vcard', 'import contacts', 'contacts to phone', 'excel to vcf', 'spreadsheet to contacts', 'vcf'] }),
  defineTool(excelMerge, { id: 'excel-merge', name: 'Merge Excel Files', category: 'data',
    description: 'Merge Excel .xlsx workbooks into one: each chosen sheet as its own sheet, or every sheet\'s rows stacked into a single sheet with columns lined up by header. Cell values and number formats are kept; formulas become their stored results, and styling, merged cells, charts and pictures are not carried over. Returns the new .xlsx.',
    keywords: ['combine excel files', 'merge workbooks', 'merge sheets', 'consolidate', 'append sheets', 'xlsx'] }),
  defineTool(chartMaker, { id: 'chart-maker', name: 'Chart Maker', category: 'data',
    description: 'Draw a bar, line, pie, donut, scatter or histogram chart from a CSV table or typed numbers, as an SVG or PNG file. Rows sharing a label are summed (or averaged, counted, ...); the text result lists every value drawn.',
    keywords: ['graph maker', 'make a chart', 'bar chart', 'pie chart', 'line graph', 'histogram', 'donut chart', 'scatter plot', 'plot numbers'] }),
];
