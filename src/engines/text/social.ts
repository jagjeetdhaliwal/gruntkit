import { ToolError, type Engine } from '../../registry.ts';
import { graphemeCount, graphemes, wholeNumber } from './shared.ts';

const LINK = /https?:\/\/[^\s]+/g;
const methods = ['graphemes', 'codepoints', 'utf16', 'bytes'] as const;

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const HASHTAG = /(^|[^\p{L}\p{M}\p{N}_&#])#((?:[\p{L}\p{M}\p{N}_]|[\u200c\u200d](?=[\p{L}\p{M}\p{N}]))+)/gu;
const MENTION = /(^|[^\p{L}\p{N}_@.])@([A-Za-z0-9_](?:[A-Za-z0-9_.]{0,29}[A-Za-z0-9_])?)/gu;

/** Emoji (one per user-perceived character), hashtags and @mentions in a post. */
function extras(text: string): { emoji: string[]; hashtags: string[]; mentions: string[] } {
  const emoji = graphemes(text).filter((g) => EMOJI.test(g) && !/^[#*0-9©®™]$/u.test(g));
  const hashtags = [...text.matchAll(HASHTAG)].filter((m) => /\p{L}/u.test(m[2]!)).map((m) => `#${m[2]}`);
  const mentions = [...withoutEmails(text).matchAll(MENTION)].map((m) => `@${m[2]}`);
  return { emoji, hashtags, mentions };
}

/**
 * The text with each word that holds an email address (x@y.z) blanked out, so its "@y" is not taken
 * for a mention. Done word by word without a regular expression: /\S+@\S+\.\S+/ backtracks over every
 * start position of a long run without spaces, which made long emoji-heavy posts take minutes.
 */
function withoutEmails(text: string): string {
  return text.split(/(\s+)/).map((word) => {
    const at = word.indexOf('@', 1);
    const dot = at < 0 ? -1 : word.indexOf('.', at + 2);
    return dot >= 0 && dot <= word.length - 2 ? ' ' : word;
  }).join('');
}

function measure(text: string, method: string): number {
  switch (method) {
    case 'graphemes': return graphemeCount(text);
    case 'codepoints': return [...text].length;
    case 'utf16': return text.length;
    default: return new TextEncoder().encode(text).length;
  }
}

export const socialCount: Engine = {
  id: 'social-count',
  params: {
    input: { type: 'text', description: 'The post text.', required: true },
    limit: { type: 'number', description: 'Character limit to check against. Platforms change their limits; pass the current one.', default: 280 },
    method: { type: 'enum', values: methods, description: 'How to count: user-perceived characters, Unicode code points, UTF-16 units or UTF-8 bytes.', default: 'graphemes' },
    urlLength: { type: 'number', description: 'When above 0, every http(s) link counts as this many characters whatever its length (for platforms that shorten links); 0 counts links as written.', default: 0 },
    details: { type: 'boolean', description: 'Also list the emoji, hashtags and @mentions found, with counts.', default: false },
  },
  run({ input, limit, method, urlLength, details }) {
    wholeNumber(limit, 'limit', 1, 10_000_000);
    wholeNumber(urlLength, 'urlLength', 0, 10_000);
    const links: string[] = urlLength > 0 ? input.match(LINK) ?? [] : [];
    const count = measure(urlLength > 0 ? input.replace(LINK, '') : input, method) + links.length * urlLength;
    const remaining = limit - count;
    const data = {
      count, limit, remaining, fits: remaining >= 0, method, links: links.length,
      graphemes: graphemeCount(input), codepoints: [...input].length, utf16: input.length, bytes: new TextEncoder().encode(input).length,
    };
    const verdict = remaining >= 0 ? `fits, ${remaining} left` : `over by ${-remaining}`;
    const found = extras(input);
    const lines = [`${count} / ${limit} (${verdict})`];
    if (details) {
      // Each different one once, with "x2" after those that appear more than once.
      const list = (label: string, items: string[]) => {
        const counts = new Map<string, number>();
        for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
        return `${label}: ${items.length}${items.length ? ` (${[...counts].map(([item, n]) => (n > 1 ? `${item} x${n}` : item)).join(', ')})` : ''}`;
      };
      lines.push(list('Emoji', found.emoji), list('Hashtags', found.hashtags), list('Mentions', found.mentions));
    }
    return { text: lines.join('\n'), data: { ...data, emoji: found.emoji.length, hashtags: found.hashtags.length, mentions: found.mentions.length } };
  },
};

const FILLERS: Record<string, string> = { 'braille-blank': '⠀', 'zero-width-space': '​', dot: '.' };

export const captionFormat: Engine = {
  id: 'caption-format',
  params: {
    input: { type: 'text', description: 'The caption or post text.', required: true },
    filler: { type: 'enum', values: Object.keys(FILLERS), description: 'What to put on blank lines so they are not empty: U+2800 braille blank, U+200B zero-width space, or a visible dot.', default: 'braille-blank' },
  },
  run({ input, filler }) {
    const lines: string[] = input.split(/\r\n|\r|\n/).map((line: string) => line.replace(/\s+$/u, ''));
    while (lines.length > 0 && lines[0] === '') lines.shift();
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    let filled = 0;
    const out = lines.map((line) => {
      if (line !== '') return line;
      filled++;
      return FILLERS[filler]!;
    });
    return { text: out.join('\n'), data: { lines: out.length, blankLinesFilled: filled } };
  },
};

const tagStyles = ['capitalize', 'lower', 'preserve'] as const;

export const hashtagFormat: Engine = {
  id: 'hashtag-format',
  params: {
    input: { type: 'text', description: 'Words or phrases, separated by commas or new lines. A leading # is optional.', required: true },
    style: { type: 'enum', values: tagStyles, description: 'capitalize: upper-case the first letter of each word of a phrase (#TravelPhotography); lower: all lower case; preserve: keep the letters as typed.', default: 'capitalize' },
    separator: { type: 'enum', values: ['space', 'newline'], description: 'What goes between hashtags in the output.', default: 'space' },
    max: { type: 'number', description: 'Keep at most this many hashtags; 0 keeps all.', default: 0 },
  },
  run({ input, style, separator, max }) {
    wholeNumber(max, 'max', 0, 100_000);
    const seen = new Set<string>();
    const hashtags: string[] = [];
    for (const item of input.split(/[,\r\n]+/) as string[]) {
      // An apostrophe inside a word (don't, l'amour) joins it: #DontStop, not #DonTStop.
      const words = item.replace(/(?<=[\p{L}\p{M}\p{N}])['\u2019\u02bc](?=\p{L})/gu, '').match(/[\p{L}\p{M}\p{N}_]+/gu) ?? [];
      const body = words.map((word) => {
        if (style === 'lower') return word.toLowerCase();
        if (style === 'capitalize') return word.charAt(0).toUpperCase() + word.slice(1);
        return word;
      }).join('');
      if (body === '' || seen.has(body.toLowerCase())) continue;
      seen.add(body.toLowerCase());
      hashtags.push(`#${body}`);
    }
    const kept = max > 0 ? hashtags.slice(0, max) : hashtags;
    const text = kept.join(separator === 'newline' ? '\n' : ' ');
    return { text, data: { count: kept.length, characters: [...text].length, hashtags: kept } };
  },
};

interface Unit { text: string; joiner: string }

const size = (text: string) => [...text].length;

/** Sentences, each with the separator that joined it to the text before it. */
function units(input: string): Unit[] {
  const out: Unit[] = [];
  input.trim().split(/\n[^\S\n]*(?:\n[^\S\n]*)+/).forEach((paragraph) => {
    paragraph.split('\n').forEach((line, lineIndex) => {
      line.trim().split(/(?<=[.!?…]["'’”)\]]*)\s+/u).filter(Boolean).forEach((sentence, i) => {
        out.push({ text: sentence, joiner: i > 0 ? ' ' : lineIndex > 0 ? '\n' : '\n\n' });
      });
    });
  });
  return out;
}

function pack(input: string, budget: number): string[] {
  const posts: string[] = [];
  let current = '';
  const flush = () => { if (current !== '') posts.push(current); current = ''; };
  for (const unit of units(input)) {
    const joined = current === '' ? unit.text : current + unit.joiner + unit.text;
    if (size(joined) <= budget) { current = joined; continue; }
    flush();
    if (size(unit.text) <= budget) { current = unit.text; continue; }
    // A sentence longer than one post: fill word by word, cutting only words that cannot fit at all.
    for (const word of unit.text.split(/\s+/)) {
      const next = current === '' ? word : `${current} ${word}`;
      if (size(next) <= budget) { current = next; continue; }
      flush();
      const chars = [...word];
      while (chars.length > budget) posts.push(chars.splice(0, budget).join(''));
      current = chars.join('');
    }
  }
  flush();
  return posts;
}

export const threadSplit: Engine = {
  id: 'thread-split',
  params: {
    input: { type: 'text', description: 'The long text to split into posts.', required: true },
    limit: { type: 'number', description: 'Maximum length of one post in Unicode code points, numbering included. Platforms change their limits; pass the current one.', default: 280 },
    numbering: { type: 'enum', values: ['suffix', 'prefix', 'none'], description: 'Add a counter such as 2/5 at the end or the start of each post. A text that fits in one post is never numbered.', default: 'suffix' },
  },
  run({ input, limit, numbering }) {
    wholeNumber(limit, 'limit', 10, 1_000_000);
    const text: string = input.replace(/\r\n|\r/g, '\n');
    if (text.trim() === '') throw new ToolError('"input" is empty; pass the text to split');
    let posts = pack(text, limit);
    if (posts.length > 1 && numbering !== 'none') {
      // The counter takes room, and how much depends on the number of posts, so widen until it is stable.
      for (let digits = 1; ; digits++) {
        const budget = limit - (2 * digits + 2);
        if (budget < 1) throw new ToolError('"limit" is too small to fit a counter; raise it or set numbering to none');
        posts = pack(text, budget);
        if (String(posts.length).length <= digits) break;
      }
      const total = posts.length;
      posts = posts.map((post, i) => (numbering === 'prefix' ? `${i + 1}/${total} ${post}` : `${post} ${i + 1}/${total}`));
    }
    return {
      text: posts.join('\n\n---\n\n'),
      data: { count: posts.length, limit, posts: posts.map((post) => ({ text: post, length: size(post) })) },
    };
  },
};
