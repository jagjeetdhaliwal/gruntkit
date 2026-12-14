import type { Engine, FileData } from '../../registry.ts';
import { describeSize, extensionOf, formatBytes } from './util.ts';
import { maxOf } from '../extremes.ts';

const share = (part: number, total: number): string => (total === 0 ? '0.0%' : `${((part / total) * 100).toFixed(1)}%`);

function table(rows: string[][], rightAligned: number[]): string[] {
  const widths = rows[0]!.map((_, column) => maxOf(rows.map((row) => row[column]!.length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : rightAligned.includes(column) ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!))).join('  '));
}

export const fileSizes: Engine = {
  id: 'file-sizes',
  params: {
    inputs: { type: 'file', multiple: true, description: 'The files to measure. To analyse a folder, pass the files in it.', required: true },
    view: { type: 'enum', values: ['files', 'types'], description: 'files: one row per file, largest first. types: one row per extension.', default: 'files' },
  },
  run({ inputs, view }) {
    const files = (inputs as FileData[]).map((file) => ({ name: file.name, size: file.bytes.length, extension: /\.tar\.(?:gz|bz2|xz|zst)$/i.test(file.name) && !/^\.tar\./i.test(file.name) ? `tar.${extensionOf(file.name)}` : extensionOf(file.name) }));
    const total = files.reduce((sum, file) => sum + file.size, 0);
    const sorted = [...files].sort((a, b) => b.size - a.size || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const sizes = sorted.map((file) => file.size).reverse();
    const middle = sizes.length >> 1;
    const median = sizes.length % 2 === 1 ? sizes[middle]! : (sizes[middle - 1]! + sizes[middle]!) / 2;
    const summary = {
      files: files.length,
      totalSize: total,
      meanSize: total / files.length,
      medianSize: median,
      largest: { name: sorted[0]!.name, size: sorted[0]!.size },
      smallest: { name: sorted.at(-1)!.name, size: sorted.at(-1)!.size },
    };
    const head = [
      `${files.length} ${files.length === 1 ? 'file' : 'files'}, ${describeSize(total)} in total`,
      `mean ${formatBytes(Math.round(summary.meanSize))}, median ${formatBytes(Math.round(median))}, largest ${formatBytes(summary.largest.size)} (${summary.largest.name}), smallest ${formatBytes(summary.smallest.size)} (${summary.smallest.name})`,
      '',
    ];

    if (view === 'types') {
      const groups = new Map<string, { extension: string; files: number; size: number }>();
      for (const file of files) {
        const group = groups.get(file.extension) ?? { extension: file.extension, files: 0, size: 0 };
        group.files++;
        group.size += file.size;
        groups.set(file.extension, group);
      }
      const types = [...groups.values()].sort((a, b) => b.size - a.size || b.files - a.files || (a.extension < b.extension ? -1 : 1));
      const rows = [['bytes', 'size', 'share', 'files', 'type'], ...types.map((group) => [String(group.size), formatBytes(group.size), share(group.size, total), String(group.files), group.extension ? `.${group.extension}` : '(no extension)'])];
      return { text: [...head, ...table(rows, [0, 1, 2, 3])].join('\n'), data: { ...summary, types: types.map((group) => ({ ...group, share: total === 0 ? 0 : group.size / total })) } };
    }

    const rows = [['bytes', 'size', 'share', 'name'], ...sorted.map((file) => [String(file.size), formatBytes(file.size), share(file.size, total), file.name])];
    return { text: [...head, ...table(rows, [0, 1, 2])].join('\n'), data: { ...summary, list: sorted.map((file) => ({ name: file.name, size: file.size, share: total === 0 ? 0 : file.size / total })) } };
  },
};
