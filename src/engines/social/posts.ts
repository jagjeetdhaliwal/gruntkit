import { isValidPhoneNumber } from 'libphonenumber-js';
import { ToolError, type Engine } from '../../registry.ts';
import { encodeQr, qrSvg } from '../design/qr.ts';
import { encodeComponent } from '../uri.ts';

// Text-only social helpers: WhatsApp click-to-chat links and formatting, YouTube chapter lists
// and engagement rate.

// ------------------------------------------------------------------ WhatsApp link

export const whatsappLink: Engine = {
  id: 'whatsapp-link',
  params: {
    phone: { type: 'string', description: 'The number to chat with, in international form with its country code, such as +1 202 555 0143; empty makes a link that lets the sender pick a chat.', default: '' },
    message: { type: 'text', description: 'Message to fill in, which the sender can still edit before sending.', default: '' },
  },
  run({ phone, message }) {
    const raw = String(phone).trim();
    let digits = '';
    let warning = '';
    if (raw) {
      if (/[^\d\s()+.-]/.test(raw)) throw new ToolError('phone may hold only digits, spaces, brackets, dots, dashes and a leading +');
      digits = raw.replace(/\D/g, '');
      // A country code never starts with 0: a leading 0 (without 00) is a national number's trunk prefix.
      if (/^0(?!0)/.test(digits) && !raw.startsWith('+')) throw new ToolError(`phone "${raw}" is a national number (it starts with 0); write it in international form with its country code and without the leading 0, such as +44 7700 900123 for 07700 900123`);
      if (raw.startsWith('+') && digits.startsWith('0')) throw new ToolError(`phone "${raw}": a country code never starts with 0; write the country code after the +, then the number without its leading 0`);
      if (!raw.startsWith('+') && digits.startsWith('00')) digits = digits.slice(2);
      if (digits.length < 7 || digits.length > 15) throw new ToolError('phone must be a full international number with its country code (7 to 15 digits), such as +1 202 555 0143');
      if (!isValidPhoneNumber(`+${digits}`)) warning = `+${digits} does not look like a valid number for its country code; check it includes the country code and no leading 0 of the local number.`;
    }
    const text = String(message);
    const link = `https://wa.me/${digits}${text.trim() ? `?text=${encodeComponent(text, 'The message')}` : ''}`;
    const svg = qrSvg(encodeQr(new TextEncoder().encode(link), 'M'), { scale: 6, margin: 4, dark: '#000000', light: '#ffffff' });
    return {
      text: [link, ...(warning ? ['', `Warning: ${warning}`] : []), '', `HTML: <a href="${link.replace(/&/g, '&amp;')}">Chat on WhatsApp</a>`].join('\n'),
      data: { link, phone: digits ? `+${digits}` : '', valid: digits ? !warning : null, svg },
    };
  },
};

// ------------------------------------------------------------------ WhatsApp formatting

// WhatsApp marks text with *bold*, _italic_, ~strikethrough~, `inline code` and ```monospace```.
// A marker counts only at a word edge: after a space or punctuation and before one.
const EDGE_BEFORE = '(^|[\\s(\\[{"\'“‘])';
const EDGE_AFTER = '(?=$|[\\s.,!?;:)\\]}"\'”’])';
const marked = (marker: string) => new RegExp(`${EDGE_BEFORE}${marker}(?=\\S)([^\\n]*?\\S)${marker}${EDGE_AFTER}`, 'gm');

function fromMarkdown(text: string): string {
  const slots: string[] = [];
  const keep = (value: string) => `\u0000${slots.push(value) - 1}\u0000`;
  let out = text
    .replace(/```[\s\S]*?```/g, keep)
    .replace(/`[^`\n]+`/g, keep)
    .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, (_, heading: string) => keep(`*${heading}*`))
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/(\*\*\*|___)(?=\S)([^\n]*?\S)\1/g, (_, __, inner: string) => keep(`*_${inner}_*`))
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, (_, __, inner: string) => keep(`*${inner}*`))
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, (_, inner: string) => keep(`~${inner}~`))
    .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?!\*)/gm, (_, before: string, inner: string) => `${before}${keep(`_${inner}_`)}`)
    .replace(/^(\s*)[*+]\s+/gm, '$1- ');
  while (/\u0000\d+\u0000/.test(out)) out = out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => slots[Number(i)]!);
  return out;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function toHtml(text: string): string {
  const blocks: string[] = [];
  let html = escapeHtml(text).replace(/```([\s\S]*?)```/g, (_, code: string) => `\u0000${blocks.push(`<pre>${code}</pre>`) - 1}\u0000`);
  html = html.replace(/`([^`\n]+)`/g, (_, code: string) => `\u0000${blocks.push(`<code>${code}</code>`) - 1}\u0000`);
  html = html.replace(marked('\\*'), '$1<strong>$2</strong>').replace(marked('_'), '$1<em>$2</em>').replace(marked('~'), '$1<s>$2</s>');
  html = html.replace(/^&gt; ?(.*)$/gm, '<blockquote>$1</blockquote>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, i: string) => blocks[Number(i)]!).replace(/\n/g, '<br>\n');
}

function strip(text: string): string {
  let out = text.replace(/```([\s\S]*?)```/g, '$1').replace(/`([^`\n]+)`/g, '$1');
  for (const marker of ['\\*', '_', '~']) out = out.replace(marked(marker), '$1$2');
  return out;
}

export const whatsappFormat: Engine = {
  id: 'whatsapp-format',
  params: {
    input: { type: 'text', description: 'The message.', required: true },
    mode: { type: 'enum', values: ['from-markdown', 'preview', 'plain'], description: 'from-markdown turns **bold**, *italic*, ~~struck~~ and # headings into WhatsApp\'s markers; preview shows WhatsApp-formatted text as HTML; plain removes the markers.', default: 'from-markdown' },
  },
  run({ input, mode }) {
    const text = String(input);
    const out = mode === 'from-markdown' ? fromMarkdown(text) : mode === 'preview' ? toHtml(text) : strip(text);
    return { text: out, data: { mode, characters: [...out].length } };
  },
};

// ------------------------------------------------------------------ YouTube chapters

const TIME = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})/;
const BRACKETED = new RegExp(String.raw`\(\s*${TIME.source}\s*\)|\[\s*${TIME.source}\s*\]`);

function videoId(text: string): string {
  const value = text.trim();
  if (!value) return '';
  if (/^[\w-]{11}$/.test(value)) return value;
  const match = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(value);
  if (!match) throw new ToolError('video must be a YouTube link or an 11-character video ID');
  return match[1]!;
}

const clock = (seconds: number, long: boolean) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return long ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

export const youtubeChapters: Engine = {
  id: 'youtube-chapters',
  params: {
    input: { type: 'text', description: 'One chapter per line: a time (m:ss or h:mm:ss) and a title, in either order, such as "1:05 Setting up".', required: true },
    video: { type: 'string', description: 'The video\'s link or ID, to also make a link that opens at each chapter.', default: '' },
  },
  run({ input, video }) {
    const id = videoId(String(video));
    const chapters: { seconds: number; title: string }[] = [];
    String(input).split(/\r?\n/).forEach((line, index) => {
      if (!line.trim()) return;
      const match = TIME.exec(line);
      if (!match) throw new ToolError(`Line ${index + 1} has no time in m:ss or h:mm:ss form: "${line.trim()}"`);
      const [h, m, s] = [Number(match[1] ?? 0), Number(match[2]), Number(match[3])];
      if (s > 59 || (match[1] !== undefined && m > 59)) throw new ToolError(`Line ${index + 1}: "${match[0]}" is not a valid time`);
      // A time in brackets, (0:00) or [0:00], goes with its brackets; a list marker before the time (-, •, 1.) goes too.
      const bracketed = BRACKETED.exec(line);
      const [from, to] = bracketed && bracketed.index < match.index && match.index < bracketed.index + bracketed[0].length ? [bracketed.index, bracketed.index + bracketed[0].length] : [match.index, match.index + match[0].length];
      const before = line.slice(0, from);
      const title = ((/^\s*(?:[-*•·–—]|\d{1,3}[.)])?\s*$/.test(before) ? '' : before) + line.slice(to)).replace(/^[\s\-–—:|.)\]]+|[\s\-–—:|(\[]+$/g, '').trim();
      if (!title) throw new ToolError(`Line ${index + 1} has a time but no title`);
      chapters.push({ seconds: h * 3600 + m * 60 + s, title });
    });
    if (!chapters.length) throw new ToolError('Give at least one chapter');
    chapters.sort((a, b) => a.seconds - b.seconds);
    const problems: string[] = [];
    if (chapters[0]!.seconds !== 0) problems.push('The first chapter must start at 0:00.');
    if (chapters.length < 3) problems.push('YouTube needs at least 3 chapters.');
    chapters.forEach((c, i) => {
      const next = chapters[i + 1];
      if (next && next.seconds - c.seconds < 10) problems.push(`"${c.title}" lasts ${next.seconds - c.seconds} s; each chapter must be at least 10 seconds long.`);
      if (next && next.seconds === c.seconds) problems.push(`Two chapters start at ${clock(c.seconds, false)}.`);
    });
    const long = chapters[chapters.length - 1]!.seconds >= 3600;
    const lines = chapters.map((c) => `${clock(c.seconds, long)} ${c.title}`);
    const links = id ? chapters.map((c) => `https://youtu.be/${id}${c.seconds ? `?t=${c.seconds}` : ''}`) : [];
    const text = [
      ...lines,
      '',
      problems.length ? `YouTube will not show these as chapters yet:\n${problems.map((p) => `- ${p}`).join('\n')}` : 'Paste these lines into the video description; YouTube turns them into chapters.',
      ...(links.length ? ['', 'Links to each chapter:', ...chapters.map((c, i) => `${c.title}: ${links[i]}`)] : []),
    ].join('\n');
    return { text, data: { ok: problems.length === 0, problems, chapters: chapters.map((c, i) => ({ ...c, time: clock(c.seconds, long), ...(id ? { link: links[i] } : {}) })) } };
  },
};

// ------------------------------------------------------------------ engagement rate

export const engagementRate: Engine = {
  id: 'engagement-rate',
  formula: {
    lines: ['rate = each ÷ audience × 100', 'each = total ÷ posts', 'total = likes + comments + shares + saves'],
    where: {
      rate: 'the engagement rate in percent', each: 'the interactions on one post, on average', total: 'the interactions on all the posts',
      audience: 'the followers, the reach or the impressions the rate is measured against', posts: 'the number of posts the counts cover',
      likes: 'the likes or reactions', comments: 'the comments', shares: 'the shares, reposts or sends', saves: 'the saves or bookmarks',
    },
    assumes: ['A like, a comment, a share and a save each count as one interaction.', 'The rate and the interactions on one post are rounded to two decimal places.'],
    inputs: { audience: 'audience', posts: 'posts', likes: 'likes', comments: 'comments', shares: 'shares', saves: 'saves' },
    results: { rate: 'rate', each: 'perPost', total: 'interactions' },
    within: { rate: 0.005, each: 0.005 },
    cases: [{ likes: 1200, comments: 80, shares: 15, saves: 5, audience: 40000 }, { likes: 900, comments: 60, audience: 8000, by: 'reach', posts: 3 }, { likes: 431, comments: 27, shares: 9, saves: 44, audience: 15250, posts: 7 }],
  },
  params: {
    likes: { type: 'number', description: 'Likes or reactions.', default: 0 },
    comments: { type: 'number', description: 'Comments.', default: 0 },
    shares: { type: 'number', description: 'Shares, reposts or sends.', default: 0 },
    saves: { type: 'number', description: 'Saves or bookmarks.', default: 0 },
    audience: { type: 'number', description: 'What to divide by: followers, reach or impressions, as chosen in "by".', required: true },
    by: { type: 'enum', values: ['followers', 'reach', 'impressions'], description: 'followers is the usual public figure; reach (people who saw it) and impressions (times shown) come from your own analytics.', default: 'followers' },
    posts: { type: 'number', description: 'When the counts are totals over several posts, how many; the rate is then the average per post.', default: 1 },
  },
  run(args) {
    // Counts of people and actions: whole numbers only.
    for (const key of ['likes', 'comments', 'shares', 'saves']) if (!(Number.isInteger(args[key]) && args[key] >= 0)) throw new ToolError(`${key} must be 0 or more, as a whole number (got ${args[key]})`);
    if (!(Number.isInteger(args.audience) && args.audience > 0)) throw new ToolError(`${args.by} must be more than 0, as a whole number (got ${args.audience})`);
    if (!(Number.isInteger(args.posts) && args.posts >= 1)) throw new ToolError('posts must be a whole number, 1 or more');
    const interactions = args.likes + args.comments + args.shares + args.saves;
    const perPost = interactions / args.posts;
    const rate = (perPost / args.audience) * 100;
    const shown = Math.round(rate * 100) / 100;
    const fmt = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 2 });
    const text = [
      `Engagement rate: ${shown}% by ${args.by}`,
      `${fmt(interactions)} interaction${interactions === 1 ? '' : 's'}${args.posts > 1 ? ` over ${args.posts} posts (${fmt(perPost)} a post)` : ''} ÷ ${fmt(args.audience)} ${args.by} × 100`,
    ].join('\n');
    return { text, data: { rate: shown, interactions, perPost: Math.round(perPost * 100) / 100, by: args.by } };
  },
};
