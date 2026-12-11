import type { Engine } from '../../registry.ts';

export const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9](?:[A-Za-z0-9._%+-]*[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}/g;
const URL_START = /(?<![\p{L}\p{N}])(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'`]+/giu;
const HASHTAG = /(?<![\p{L}\p{N}_&#])#[\p{L}\p{N}_]+/gu;
const MENTION = /(?<![\p{L}\p{N}_@.\/])@[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*/gu;
const PHONE = /(?<![\p{L}\p{N}_+])\+?\(?\d(?:[ .()-]{0,2}\d)*(?![\p{L}\p{N}_])/gu;
// A dot after the address is allowed (end of a sentence); a dot and a digit is not (a longer dotted number).
export const IPV4 = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\d|\.\d)/g;

const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Drop sentence punctuation and unbalanced closing brackets from the end of a URL match. */
function trimUrl(url: string): string {
  for (;;) {
    const last = url.charAt(url.length - 1);
    const opener = CLOSERS[last];
    if (/[.,;:!?*]/.test(last)) url = url.slice(0, -1);
    else if (opener && url.split(last).length > url.split(opener).length) url = url.slice(0, -1);
    else return url;
  }
}

export interface Found { index: number; text: string }

const all = (text: string, pattern: RegExp): Found[] => [...text.matchAll(pattern)].map((m) => ({ index: m.index, text: m[0] }));

export const findEmails = (text: string) => all(text, EMAIL);
export const findUrls = (text: string) => all(text, URL_START).map((m) => ({ ...m, text: trimUrl(m.text) }));
export const findIps = (text: string) => all(text, IPV4);
export function findPhones(text: string): Found[] {
  return all(text, PHONE).filter((m) => {
    const digits = m.text.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15;
  });
}

// Phone numbers have their own engine (engines/data/phone.ts); findPhones stays for redaction.
const kinds = ['emails', 'urls', 'hashtags', 'mentions'] as const;

export const extract: Engine = {
  id: 'extract',
  params: {
    input: { type: 'text', description: 'The text to search.', required: true },
    kind: { type: 'enum', values: kinds, description: 'What to extract.', required: true },
    unique: { type: 'boolean', description: 'Report each distinct match once, in order of first appearance.', default: true },
  },
  run({ input, kind, unique }) {
    let found: string[];
    switch (kind as (typeof kinds)[number]) {
      case 'emails': found = findEmails(input).map((m) => m.text); break;
      case 'urls': found = findUrls(input).map((m) => m.text); break;
      case 'hashtags': found = all(input, HASHTAG).map((m) => m.text).filter((tag) => /\p{L}/u.test(tag)); break;
      default: found = all(input, MENTION).map((m) => m.text);
    }
    const matches = unique ? [...new Set(found)] : found;
    return { text: matches.join('\n'), data: { count: matches.length, matches } };
  },
};

export const extractNumbers: Engine = {
  id: 'extract-numbers',
  params: {
    input: { type: 'text', description: 'The text to search.', required: true },
    thousands: { type: 'boolean', description: 'Read commas between groups of three digits as thousands separators ("1,234,567" is one number).', default: false },
  },
  run({ input, thousands }) {
    const body = thousands ? '(?:\\d{1,3}(?:,\\d{3})+(?!\\d)|\\d+)' : '\\d+';
    const pattern = new RegExp(`(?:(?<![\\p{L}\\p{N}])-)?${body}(?:\\.\\d+)?`, 'gu');
    const matches = all(input, pattern).map((m) => m.text);
    const values = matches.map((match) => Number(match.replace(/,/g, '')));
    return { text: matches.join('\n'), data: { count: matches.length, matches, values } };
  },
};
