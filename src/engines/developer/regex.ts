import { ToolError, type Engine } from '../../registry.ts';
import { checkRegexTime, userRegExp } from '../patterns.ts';
import type { Platform } from '../../platform.ts';
import { wholeNumber } from './util.ts';

const MAX_MATCHES = 10_000;

function compile(pattern: string, flags: string, forceGlobal = false): RegExp {
  if (pattern === '') throw new ToolError('pattern is empty; pass a regular expression such as \\d+');
  if (!/^[dgimsuvy]*$/.test(flags)) throw new ToolError(`flags "${flags}" has an unknown flag; JavaScript accepts d g i m s u v y`);
  const repeated = [...flags].find((flag, i) => flags.indexOf(flag) !== i);
  if (repeated) throw new ToolError(`flags "${flags}" repeats ${repeated}; give each flag once`);
  const all = forceGlobal && !flags.includes('g') ? `${flags}g` : flags;
  return userRegExp(pattern, all, '"pattern"');
}

/** Refuse a pattern that backtracks without end on this input, before running it here. */
const guard = (platform: Platform, regex: RegExp, input: string) => checkRegexTime(platform, [{ source: regex.source, flags: regex.flags, inputs: [input], what: '"pattern"' }]);

function collect(regex: RegExp, input: string): RegExpExecArray[] {
  if (!regex.global) {
    const match = regex.exec(input);
    return match ? [match] : [];
  }
  const out: RegExpExecArray[] = [];
  for (const match of input.matchAll(regex)) {
    out.push(match);
    if (out.length > MAX_MATCHES) throw new ToolError(`The pattern matches more than ${MAX_MATCHES} times; narrow it or shorten the input`);
  }
  return out;
}

const pattern = { type: 'string', description: 'JavaScript regular expression source, without the surrounding slashes.', required: true } as const;
const flagsParam = (fallback: string, note: string) => ({ type: 'string', description: `Regex flags (any of d g i m s u v y). ${note}`, default: fallback }) as const;

export const regexTest: Engine = {
  id: 'regex-test',
  params: {
    input: { type: 'text', description: 'The text to test the pattern against.', required: true },
    pattern: { ...pattern, description: 'JavaScript regular expression source, such as \\d+. A literal pasted from code, such as /\\d+/g, is read as its pattern and flags.' },
    flags: flagsParam('g', 'Without g only the first match is reported.'),
  },
  async run({ input, pattern, flags }, platform) {
    // A literal copied from JavaScript (/\d+/g) is read as its source and flags. Without flags it is taken
    // that way only when the inside looks like a regex, so a plain path such as /api/ still matches itself.
    const literal = /^\/(.+)\/([dgimsuvy]*)$/s.exec(pattern);
    const isLiteral = literal !== null && (literal[2] !== '' || /[\\[\](){}*+?^$|.]/.test(literal[1]!));
    const source = isLiteral ? literal![1]! : (pattern as string);
    const allFlags = isLiteral ? [...new Set([...(flags as string), ...literal![2]!])].join('') : (flags as string);
    const regex = compile(source, allFlags);
    await guard(platform, regex, input);
    const matches = collect(regex, input).map((match) => ({
      match: match[0],
      index: match.index,
      end: match.index + match[0].length,
      groups: match.slice(1).map((group) => group ?? null),
      named: match.groups ? { ...match.groups } : {},
    }));
    const named = (m: (typeof matches)[number]) => Object.entries(m.named).map(([name, value]) => `${name}=${value === undefined ? 'unset' : JSON.stringify(value)}`).join(', ');
    const lines = matches.map((m, i) => `${i + 1}. [${m.index}-${m.end}] ${JSON.stringify(m.match)}${m.groups.length ? ` groups: ${JSON.stringify(m.groups)}` : ''}${Object.keys(m.named).length ? ` named: ${named(m)}` : ''}`);
    const text = [`${matches.length} ${matches.length === 1 ? 'match' : 'matches'} for /${regex.source}/${regex.flags}`, ...lines].join('\n');
    const note = isLiteral ? `Read as a JavaScript regex literal: pattern ${source}, flags ${allFlags || '(none)'}. To match the slashes themselves, write them as \\/.` : undefined;
    return { text, data: { matched: matches.length > 0, count: matches.length, matches }, ...(note ? { note } : {}) };
  },
};

export const regexExtract: Engine = {
  id: 'regex-extract',
  params: {
    input: { type: 'text', description: 'The text to search.', required: true },
    pattern,
    flags: flagsParam('', 'g is always applied.'),
    group: { type: 'string', description: 'What to return for each match: 0 for the whole match, or a capture group number or name.', default: '0' },
    unique: { type: 'boolean', description: 'Drop repeated values, keeping the first of each.', default: false },
  },
  async run({ input, pattern, flags, group, unique }, platform) {
    const regex = compile(pattern, flags, true);
    await guard(platform, regex, input);
    const key = /^\d+$/.test(group) ? Number(group) : (group as string);
    // A pattern that can match nothing (\d*) matches the empty string between characters; those matches are skipped, as grep -o does.
    const found = collect(regex, input);
    const matched = found.filter((match) => match[0] !== '');
    const skipped = found.length - matched.length;
    let values = matched.map((match) => {
      if (typeof key === 'number') {
        if (key >= match.length) throw new ToolError(`group ${key} does not exist; the pattern has ${match.length - 1} capture group(s)`);
        return match[key];
      }
      if (!match.groups || !(key in match.groups)) throw new ToolError(`The pattern has no capture group named "${key}"`);
      return match.groups[key];
    }).filter((value): value is string => value !== undefined);
    if (unique) values = [...new Set(values)];
    const note = skipped ? `${skipped} empty match${skipped === 1 ? ' was' : 'es were'} skipped: the pattern can match nothing at all (use + rather than * to need at least one character).` : undefined;
    return { text: values.join('\n'), data: { count: values.length, matches: values, ...(skipped ? { emptySkipped: skipped } : {}) }, ...(note ? { note } : {}) };
  },
};

export const regexSplit: Engine = {
  id: 'regex-split',
  params: {
    input: { type: 'text', description: 'The text to split.', required: true },
    pattern,
    flags: flagsParam('', ''),
    limit: { type: 'number', description: 'Return at most this many pieces (0 for no limit).', default: 0 },
    dropEmpty: { type: 'boolean', description: 'Leave out empty pieces.', default: false },
  },
  async run({ input, pattern, flags, limit, dropEmpty }, platform) {
    wholeNumber(limit, 'limit', 0, 1_000_000);
    const regex = compile(pattern, flags);
    await guard(platform, regex, input);
    // String.split also returns captured groups; count them so only the pieces are kept.
    const groupCount = userRegExp(`${regex.source}|`, regex.flags.replace(/[gy]/g, ''), '"pattern"').exec('')!.length - 1;
    let parts = (input as string).split(regex).filter((_, i) => i % (groupCount + 1) === 0) as string[];
    if (dropEmpty) parts = parts.filter((part) => part !== '');
    if (limit > 0) parts = parts.slice(0, limit);
    return { text: parts.join('\n'), data: { count: parts.length, parts } };
  },
};

export const regexEscape: Engine = {
  id: 'regex-escape',
  params: { input: { type: 'text', description: 'Literal text to match exactly.', required: true } },
  run({ input }) {
    const text = (input as string).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
    return { text };
  },
};
