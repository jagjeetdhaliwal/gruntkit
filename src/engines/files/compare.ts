import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describeSize, equalBytes, sha256, wholeNumber } from './util.ts';
import { pushAll } from '../extremes.ts';

const hexByte = (byte: number) => byte.toString(16).padStart(2, '0');
const hexOffset = (offset: number) => `0x${offset.toString(16).padStart(8, '0')}`;

export const fileCompare: Engine = {
  id: 'file-compare',
  params: {
    inputs: { type: 'file', multiple: true, description: 'Exactly two files to compare.', required: true },
    maxDifferences: { type: 'number', description: 'How many differing byte positions to list (0-1000).', default: 16 },
  },
  async run({ inputs, maxDifferences }) {
    const files = inputs as FileData[];
    if (files.length !== 2) throw new ToolError(`Give exactly two files to compare (got ${files.length})`);
    wholeNumber(maxDifferences, 'maxDifferences', 0, 1000);
    const [a, b] = [files[0]!, files[1]!];
    const common = Math.min(a.bytes.length, b.bytes.length);
    let differing = 0;
    let first = -1;
    const differences: { offset: number; a: string; b: string }[] = [];
    for (let i = 0; i < common; i++) {
      if (a.bytes[i] === b.bytes[i]) continue;
      if (first < 0) first = i;
      if (differences.length < maxDifferences) differences.push({ offset: i, a: hexByte(a.bytes[i]!), b: hexByte(b.bytes[i]!) });
      differing++;
    }
    const sizeDifference = b.bytes.length - a.bytes.length;
    const identical = differing === 0 && sizeDifference === 0;
    // Where the files stop agreeing: the first differing byte, or the end of the shorter file.
    const firstDifference = identical ? null : first >= 0 ? first : common;
    const [hashA, hashB] = [await sha256(a.bytes), await sha256(b.bytes)];
    const lines = [
      identical ? 'identical: yes (same length and every byte equal)' : 'identical: no',
      `A: ${a.name}  ${describeSize(a.bytes.length)}  sha256 ${hashA}`,
      `B: ${b.name}  ${describeSize(b.bytes.length)}  sha256 ${hashB}`,
    ];
    if (!identical) {
      lines.push(`first difference at offset ${firstDifference} (${hexOffset(firstDifference!)})`);
      // With one file empty there is nothing in common to compare; the length line says it all.
      if (common > 0) lines.push(`differing bytes in the first ${common} bytes: ${differing}`);
      else lines.push(`${a.bytes.length === 0 ? 'A' : 'B'} is empty`);
      if (sizeDifference !== 0) lines.push(`B is ${Math.abs(sizeDifference)} bytes ${sizeDifference > 0 ? 'longer' : 'shorter'} than A`);
      if (differences.length > 0) {
        lines.push('', 'offset      A   B', ...differences.map((item) => `${hexOffset(item.offset)}  ${item.a}  ${item.b}`));
        if (differing > differences.length) lines.push(`... ${differing - differences.length} more`);
      }
    }
    return {
      text: lines.join('\n'),
      data: { identical, firstDifference, differingBytes: differing, comparedBytes: common, sizeDifference, a: { name: a.name, size: a.bytes.length, sha256: hashA }, b: { name: b.name, size: b.bytes.length, sha256: hashB }, differences },
    };
  },
};

export const duplicateFiles: Engine = {
  id: 'duplicate-files',
  params: {
    inputs: { type: 'file', multiple: true, description: 'The files to check against each other (two or more). To check a folder, pass the files in it.', required: true },
  },
  async run({ inputs }) {
    const files = inputs as FileData[];
    if (files.length < 2) throw new ToolError('Give at least two files to look for duplicates');
    // Group by SHA-256, then confirm byte for byte so a group never rests on the hash alone.
    const groups: { sha256: string; size: number; members: FileData[] }[] = [];
    const bySize = new Map<number, FileData[]>();
    for (const file of files) bySize.set(file.bytes.length, [...(bySize.get(file.bytes.length) ?? []), file]);
    for (const [size, sameSize] of bySize) {
      if (sameSize.length < 2) continue;
      const found: { sha256: string; size: number; members: FileData[] }[] = [];
      for (const file of sameSize) {
        const hash = await sha256(file.bytes);
        const group = found.find((candidate) => candidate.sha256 === hash && equalBytes(candidate.members[0]!.bytes, file.bytes));
        if (group) group.members.push(file);
        else found.push({ sha256: hash, size, members: [file] });
      }
      pushAll(groups, found.filter((group) => group.members.length > 1));
    }
    groups.sort((x, y) => y.size * (y.members.length - 1) - x.size * (x.members.length - 1) || files.indexOf(x.members[0]!) - files.indexOf(y.members[0]!));
    const redundant = groups.reduce((sum, group) => sum + group.members.length - 1, 0);
    const wasted = groups.reduce((sum, group) => sum + group.size * (group.members.length - 1), 0);
    const data = {
      files: files.length,
      duplicateGroups: groups.length,
      redundantFiles: redundant,
      reclaimableBytes: wasted,
      groups: groups.map((group) => ({ sha256: group.sha256, size: group.size, names: group.members.map((file) => file.name) })),
    };
    if (groups.length === 0) return { text: `No duplicates: all ${files.length} files have different content.`, data };
    const lines = [`${groups.length} ${groups.length === 1 ? 'group' : 'groups'} of identical files among ${files.length}; ${redundant} redundant ${redundant === 1 ? 'copy' : 'copies'}, ${describeSize(wasted)} reclaimable`];
    groups.forEach((group, index) => {
      lines.push('', `[${index + 1}] ${group.members.length} files, ${describeSize(group.size)} each, sha256 ${group.sha256}`, ...group.members.map((file) => `  ${file.name}`));
    });
    return { text: lines.join('\n'), data };
  },
};
