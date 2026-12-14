import { ToolError, type Engine } from '../../registry.ts';
import { graphemeCount, graphemes, wholeNumber } from './shared.ts';

const LINK = /https?:\/\/[^\s]+/g;
const methods = ['x', 'graphemes', 'codepoints', 'utf16', 'bytes'] as const;

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const isEmoji = (g: string) => EMOJI.test(g) && !/^[#*0-9\u00a9\u00ae\u2122]$/u.test(g);

// X's weighted count, from twitter-text's config v3 (https://docs.x.com/resources/fundamentals/counting-characters,
// https://github.com/twitter/twitter-text/blob/master/config/v3.json): the text is taken in NFC; code points
// U+0000-10FF, U+2000-200D, U+2010-201F and U+2032-2037 weigh 1 and all others (CJK among them) 2; an emoji
// weighs 2 however many code points it joins; every link counts as 23, the length of a t.co link.
const X_LIGHT: [number, number][] = [[0x0000, 0x10ff], [0x2000, 0x200d], [0x2010, 0x201f], [0x2032, 0x2037]];
const X_LINK_LENGTH = 23;
// X also links bare domains (example.com/x); twitter-text checks the full list of TLDs, these are the common ones.
const TLDS = 'com|net|org|edu|gov|info|biz|io|co|ai|app|dev|me|ly|tv|xyz|blog|shop|news|uk|us|ca|au|de|fr|es|it|nl|eu|jp|in|br';
const LINK_END = String.raw`[^\s.,!?;:'"\u201c\u201d\u2018\u2019)\]}>]`;
/** A link as X finds one: with http(s):// or www., or a bare domain with a common TLD; trailing punctuation is left out. */
const X_LINK = new RegExp(String.raw`(?:https?:\/\/|\bwww\.)[^\s]*${LINK_END}|(?<![\w@.\-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}\-]*[\p{L}\p{N}])?\.)+(?:${TLDS})\b(?:\/(?:[^\s]*${LINK_END})?)?`, 'giu');

const xWeight = (g: string) => (isEmoji(g) ? 2 : [...g].reduce((sum, c) => {
  const code = c.codePointAt(0)!;
  return sum + (X_LIGHT.some(([from, to]) => code >= from && code <= to) ? 1 : 2);
}, 0));

/** The length X gives a post, and how many links it found. */
export function xCount(text: string): { count: number; links: number } {
  const parts = text.normalize('NFC').split(X_LINK);
  let count = (parts.length - 1) * X_LINK_LENGTH;
  for (const part of parts) for (const g of graphemes(part)) count += xWeight(g);
  return { count, links: parts.length - 1 };
}

export const X_RULE = 'X\'s weighted count (CJK characters and emoji 2 each, every link 23, other characters 1)';

/** Whether a word holds a link, which must never be cut. */
const ONE_LINK = new RegExp(X_LINK.source, 'iu');
const hasLink = (word: string) => /:\/\//.test(word) || ONE_LINK.test(word);
const HASHTAG = /(^|[^\p{L}\p{M}\p{N}_&#])#((?:[\p{L}\p{M}\p{N}_]|[\u200c\u200d](?=[\p{L}\p{M}\p{N}]))+)/gu;
const MENTION = /(^|[^\p{L}\p{N}_@.])@([A-Za-z0-9_](?:[A-Za-z0-9_.]{0,29}[A-Za-z0-9_])?)/gu;

/** Emoji (one per user-perceived character), hashtags and @mentions in a post. */
function extras(text: string): { emoji: string[]; hashtags: string[]; mentions: string[] } {
  const emoji = graphemes(text).filter(isEmoji);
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
    case 'x': return xCount(text).count;
    case 'graphemes': return graphemeCount(text);
    case 'codepoints': return [...text].length;
    case 'utf16': return text.length;
    default: return new TextEncoder().encode(text).length;
  }
}

const RULES: Record<string, string> = {
  graphemes: 'characters as seen (graphemes: an emoji with a skin tone or a flag is one)',
  codepoints: 'Unicode code points',
  utf16: 'UTF-16 units',
  bytes: 'UTF-8 bytes',
};

/** Common post limits, each counted the way its platform counts. Limits as of December 2026. */
const PLATFORMS: { name: string; limit: number; x?: boolean }[] = [
  { name: 'X post', limit: 280, x: true },
  { name: 'Bluesky post', limit: 300 },
  { name: 'Threads post', limit: 500 },
  { name: 'Instagram caption', limit: 2200 },
  { name: 'LinkedIn post', limit: 3000 },
];

export const socialCount: Engine = {
  id: 'social-count',
  params: {
    input: { type: 'text', description: 'The post text.', required: true },
    limit: { type: 'number', description: 'Character limit to check against. Platforms change their limits; pass the current one.', default: 280 },
    method: { type: 'enum', values: methods, description: 'How to count: x counts as X does (CJK characters and emoji 2 each, every link 23); the others count user-perceived characters, Unicode code points, UTF-16 units or UTF-8 bytes.', default: 'x' },
    urlLength: { type: 'number', description: 'When above 0, every http(s) link counts as this many characters whatever its length (for platforms that shorten links); 0 counts links as written. The x method always counts links as 23.', default: 0 },
    details: { type: 'boolean', description: 'Also list the emoji, hashtags and @mentions found, with counts.', default: false },
  },
  run({ input, limit, method, urlLength, details }) {
    wholeNumber(limit, 'limit', 1, 10_000_000);
    wholeNumber(urlLength, 'urlLength', 0, 10_000);
    const x = xCount(input);
    const fixed = method !== 'x' && urlLength > 0;
    const links: string[] = fixed ? input.match(LINK) ?? [] : [];
    const count = method === 'x' ? x.count : measure(fixed ? input.replace(LINK, '') : input, method) + links.length * urlLength;
    const remaining = limit - count;
    const shown = graphemeCount(input);
    const data = {
      count, limit, remaining, fits: remaining >= 0, method, links: method === 'x' ? x.links : links.length,
      x: x.count, graphemes: shown, codepoints: [...input].length, utf16: input.length, bytes: new TextEncoder().encode(input).length,
    };
    const verdict = remaining >= 0 ? `fits, ${remaining} left` : `over by ${-remaining}`;
    const found = extras(input);
    const rule = method === 'x' ? X_RULE : `${RULES[method]}${fixed ? `, every http(s) link as ${urlLength}` : ''}`;
    const lines = [`${count} / ${limit} (${verdict})`, `Counted as ${rule}.`, '', 'By platform (limits as of December 2026):'];
    for (const p of PLATFORMS) {
      const n = p.x ? x.count : shown;
      lines.push(`${p.name}: ${n} / ${p.limit.toLocaleString('en')}${n > p.limit ? ` (over by ${n - p.limit})` : ''}, ${p.x ? 'X\'s weighted count' : 'characters as seen'}`);
    }
    if (details) {
      // Each different one once, with "x2" after those that appear more than once.
      const list = (label: string, items: string[]) => {
        const counts = new Map<string, number>();
        for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
        return `${label}: ${items.length}${items.length ? ` (${[...counts].map(([item, n]) => (n > 1 ? `${item} x${n}` : item)).join(', ')})` : ''}`;
      };
      lines.push('', list('Emoji', found.emoji), list('Hashtags', found.hashtags), list('Mentions', found.mentions));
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
    const skipped: string[] = [];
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
      // X and Instagram link a hashtag only when it has a letter: #2024 stays plain text.
      if (!/\p{L}/u.test(body)) { skipped.push(`#${body}`); continue; }
      hashtags.push(`#${body}`);
    }
    const kept = max > 0 ? hashtags.slice(0, max) : hashtags;
    const text = kept.join(separator === 'newline' ? '\n' : ' ');
    const characters = [...text].length;
    const note = [
      `${kept.length} hashtag${kept.length === 1 ? '' : 's'}, ${characters} character${characters === 1 ? '' : 's'} in all.`,
      ...(skipped.length ? [`Skipped ${skipped.join(', ')}: a hashtag needs at least one letter, or X and Instagram leave it as plain text (write it with a word, such as #Summer2024).`] : []),
    ].join(' ');
    if (!kept.length && skipped.length) throw new ToolError(`No hashtags: ${skipped.join(', ')} ${skipped.length === 1 ? 'has' : 'have'} no letter, and X and Instagram make no hashtag of digits alone; add a word, such as #Summer2024`);
    return { text, note, data: { count: kept.length, characters, hashtags: kept, skipped } };
  },
};

interface Unit { text: string; joiner: string }

type Size = (text: string) => number;
const SIZES: Record<string, Size> = {
  x: (text) => xCount(text).count,
  graphemes: graphemeCount,
  codepoints: (text) => [...text].length,
};

/** Sentences, each with the separator that joined it to the text before it. CJK sentences end at 。！？ with no space after. */
function units(input: string): Unit[] {
  const out: Unit[] = [];
  input.trim().split(/\n[^\S\n]*(?:\n[^\S\n]*)+/).forEach((paragraph) => {
    paragraph.split('\n').forEach((line, lineIndex) => {
      const text = line.trim();
      let joiner = lineIndex > 0 ? '\n' : '\n\n';
      let start = 0;
      for (const m of text.matchAll(/(?<=[.!?…]["'’”)\]]*)\s+|(?<=[。！？][」』）]*)(?![」』）])\s*/gu)) {
        if (m.index + m[0].length >= text.length) break;
        const sentence = text.slice(start, m.index);
        if (sentence !== '') { out.push({ text: sentence, joiner }); joiner = m[0] ? ' ' : ''; }
        start = m.index + m[0].length;
      }
      if (start < text.length) out.push({ text: text.slice(start), joiner });
    });
  });
  return out;
}

function pack(input: string, budget: number, size: Size): string[] {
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
      // A link is never cut: one longer than a post goes alone in its post.
      if (hasLink(word)) { if (size(word) > budget) posts.push(word); else current = word; continue; }
      let piece = '';
      for (const g of graphemes(word)) {
        if (piece !== '' && size(piece + g) > budget) { posts.push(piece); piece = ''; }
        piece += g;
      }
      current = piece;
    }
  }
  flush();
  return posts;
}

const SPLIT_RULES: Record<string, string> = {
  x: X_RULE,
  graphemes: 'characters as seen (graphemes)',
  codepoints: 'Unicode code points',
};

export const threadSplit: Engine = {
  id: 'thread-split',
  params: {
    input: { type: 'text', description: 'The long text to split into posts.', required: true },
    limit: { type: 'number', description: 'Maximum length of one post, numbering included, counted by "method". Platforms change their limits; pass the current one.', default: 280 },
    method: { type: 'enum', values: Object.keys(SIZES), description: 'How a post is measured: x counts as X does (CJK characters and emoji 2 each, every link 23); graphemes counts characters as seen (Bluesky); codepoints counts Unicode code points.', default: 'x' },
    numbering: { type: 'enum', values: ['suffix', 'prefix', 'none'], description: 'Add a counter such as 2/5 at the end or the start of each post. A text that fits in one post is never numbered.', default: 'suffix' },
  },
  run({ input, limit, method, numbering }) {
    wholeNumber(limit, 'limit', 10, 1_000_000);
    const size = SIZES[method]!;
    const text: string = input.replace(/\r\n|\r/g, '\n');
    if (text.trim() === '') throw new ToolError('"input" is empty; pass the text to split');
    let posts = pack(text, limit, size);
    if (posts.length > 1 && numbering !== 'none') {
      // The counter takes room, and how much depends on the number of posts, so widen until it is stable.
      for (let digits = 1; ; digits++) {
        const budget = limit - (2 * digits + 2);
        if (budget < 1) throw new ToolError('"limit" is too small to fit a counter; raise it or set numbering to none');
        posts = pack(text, budget, size);
        if (String(posts.length).length <= digits) break;
      }
      const total = posts.length;
      posts = posts.map((post, i) => (numbering === 'prefix' ? `${i + 1}/${total} ${post}` : `${post} ${i + 1}/${total}`));
    }
    const measured = posts.map((post) => ({ text: post, length: size(post) }));
    const over = measured.filter((post) => post.length > limit).length;
    const note = `Counted as ${SPLIT_RULES[method]}.${over ? ` ${over} post${over === 1 ? ' is' : 's are'} over ${limit}: a link longer than a post is kept whole in its own post, since a cut link does not work.` : ''}`;
    return {
      text: posts.join('\n\n---\n\n'),
      note,
      data: { count: posts.length, limit, method, posts: measured },
    };
  },
};
