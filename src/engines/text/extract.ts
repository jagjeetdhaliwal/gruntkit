import type { Engine } from '../../registry.ts';

// Email addresses, internationalised ones included (RFC 6531: "jörg@exämple.de"). Letters of scripts
// written without spaces (Chinese, Japanese, Thai, Lao, Khmer, Myanmar) are left out, so the words
// around an ASCII address in such text are not taken into it.
const UNSPACED = String.raw`\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}`;
const E_START = String.raw`[[\p{L}\p{N}]--[${UNSPACED}]]`;
const E_CHAR = String.raw`[[\p{L}\p{M}\p{N}]--[${UNSPACED}]]`;
const E_LABEL = String.raw`${E_START}(?:(?:${E_CHAR}|-)*${E_CHAR})?`;
export const EMAIL = new RegExp(String.raw`(?<!${E_CHAR}|[._%+\-])${E_START}(?:(?:${E_CHAR}|[._%+\-])*(?:${E_CHAR}|[_%+\-]))?@(?:${E_LABEL}\.)+[\p{L}--[${UNSPACED}]][[\p{L}\p{M}]--[${UNSPACED}]]+`, 'gv');
const URL_START = /(?<![\p{L}\p{N}])(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"`]+/giu;
/** After the scheme (or www.), a URL names a host. */
const HAS_HOST = /^(?:[a-z]+:\/\/|www\.)[\p{L}\p{N}[]/iu;
/** A hashtag: # and letters, digits, underscores and combining marks (with a ZWNJ or ZWJ inside a word). */
const HASHTAG = /(?<![\p{L}\p{M}\p{N}_&#])#(?:[\p{L}\p{M}\p{N}_]|[\u200c\u200d](?=[\p{L}\p{M}\p{N}]))+/gu;
const MENTION = /(?<![\p{L}\p{M}\p{N}_@.\/])@[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*(?:\.[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*)*/gu;
const PHONE = /(?<![\p{L}\p{N}_+])\+?\(?\d(?:[ .()-]{0,2}\d)*(?![\p{L}\p{N}_])/gu;
// A dot after the address is allowed (end of a sentence); a dot and a digit is not (a longer dotted number).
export const IPV4 = /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\d|\.\d)/g;

const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Drop sentence punctuation and unbalanced closing brackets from the end of a URL match. */
function trimUrl(url: string): string {
  for (;;) {
    const last = url.charAt(url.length - 1);
    const opener = CLOSERS[last];
    if (/[.,;:!?*']/.test(last)) url = url.slice(0, -1);
    else if (opener && url.split(last).length > url.split(opener).length) url = url.slice(0, -1);
    else return url;
  }
}

export interface Found { index: number; text: string }

const all = (text: string, pattern: RegExp): Found[] => [...text.matchAll(pattern)].map((m) => ({ index: m.index, text: m[0] }));

export const findEmails = (text: string) => all(text, EMAIL);
export const findUrls = (text: string) => all(text, URL_START)
  .map((m) => {
    // A URL in single quotes ends at the closing quote (inside a URL an apostrophe is an ordinary character).
    const quoted = text[m.index - 1] === "'" && m.text.includes("'") ? m.text.slice(0, m.text.indexOf("'")) : m.text;
    return { ...m, text: trimUrl(quoted) };
  })
  .filter((m) => HAS_HOST.test(m.text));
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
      case 'hashtags': {
        // A # inside a link (https://example.com/#top) is the link's fragment, not a hashtag.
        const links = all(input, URL_START).map((m) => [m.index, m.index + m.text.length] as const);
        found = all(input, HASHTAG).filter((m) => !links.some(([from, to]) => m.index > from && m.index < to)).map((m) => m.text).filter((tag) => /\p{L}/u.test(tag));
        break;
      }
      default: found = all(input, MENTION).map((m) => m.text);
    }
    // Email addresses, hashtags and mentions are the same whatever their case (ADA@Example.COM is ada@example.com), so
    // "unique" keeps the first spelling of each. A link's path can differ by case, so links are compared as written.
    const key = kind === 'urls' ? (text: string) => text : (text: string) => text.toLowerCase();
    const seen = new Set<string>();
    const matches = unique ? found.filter((text) => !seen.has(key(text)) && Boolean(seen.add(key(text)))) : found;
    const none = { emails: 'No email addresses found.', urls: 'No links found.', hashtags: 'No hashtags found.', mentions: 'No @mentions found.' }[kind as string];
    return { text: matches.join('\n'), data: { count: matches.length, matches }, ...(matches.length === 0 && input.trim() && none ? { note: none } : {}) };
  },
};

export const extractNumbers: Engine = {
  id: 'extract-numbers',
  params: {
    input: { type: 'text', description: 'The text to search.', required: true },
    decimal: { type: 'enum', values: ['dot', 'comma'], description: 'The decimal mark: dot (1,234.56) or comma (1.234,56 or 1 234,56, as in much of Europe).', default: 'dot', valueLabels: { dot: 'Dot (1,234.56)', comma: 'Comma (1.234,56)' } },
    thousands: { type: 'boolean', description: 'Read thousands separators between groups of three digits, so "1,234,567" is one number (with a decimal comma: "1.234.567" or "1 234 567").', default: false },
  },
  run({ input, thousands, decimal }) {
    const comma = decimal === 'comma';
    // With a decimal comma, groups are split by a dot or a space (also the no-break and narrow no-break spaces).
    const group = comma ? '[. \\u00a0\\u202f]' : ',';
    const point = comma ? ',' : '\\.';
    const body = thousands ? `(?:\\d{1,3}(?:${group}\\d{3})+(?!\\d)|\\d+)` : '\\d+';
    const plain = (match: string) => (comma ? match.replace(/[. \u00a0\u202f]/g, '').replace(',', '.') : match.replace(/,/g, ''));
    // The minus may be the typographic one (U+2212, as in "−4 °C") or a hyphen; values read either as negative.
    const pattern = new RegExp(`(?:(?<![\\p{L}\\p{N}])[-\u2212])?${body}(?:${point}\\d+)?`, 'gu');
    const matches = all(input, pattern).map((m) => m.text);
    const values = matches.map((match) => Number(plain(match).replace('\u2212', '-')));
    return { text: matches.join('\n'), data: { count: matches.length, matches, values }, ...(matches.length === 0 && input.trim() ? { note: 'No numbers found.' } : {}) };
  },
};
