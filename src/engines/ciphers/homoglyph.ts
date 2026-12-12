import { ToolError, type Engine } from '../../registry.ts';
import { punyDecode, punyEncode } from '../developer/punycode.ts';

// Spots look-alike (homoglyph) characters in domain names and text, such as a
// Cyrillic "а" in "pаypal.com". Each character is reduced to the ASCII letter it
// imitates (a "skeleton", in the spirit of Unicode TS #39) and the result is
// compared with well-known domains. Only the typed text is examined; no lookup
// is made.

// Letters from other scripts that are drawn like Latin ones, lower-cased target.
const CONFUSABLE: Record<string, string> = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', һ: 'h', ӏ: 'l', ԛ: 'q', ԝ: 'w', к: 'k', м: 'm', н: 'h', т: 't', ь: 'b', п: 'n', г: 'r', л: 'n', ʏ: 'y',
  А: 'a', В: 'b', Е: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', Х: 'x', Ѕ: 's', І: 'i', Ј: 'j', Ү: 'y', Ԁ: 'd', Ԍ: 'g', Ԛ: 'q', Ԝ: 'w', Ӏ: 'l',
  // Greek
  α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', η: 'n', ω: 'w',
  Α: 'a', Β: 'b', Ε: 'e', Ζ: 'z', Η: 'h', Ι: 'i', Κ: 'k', Μ: 'm', Ν: 'n', Ο: 'o', Ρ: 'p', Τ: 't', Υ: 'y', Χ: 'x',
  // Armenian
  օ: 'o', ս: 'u', ց: 'g', հ: 'h', ո: 'n', զ: 'q', ա: 'w',
  // Latin look-alikes
  ı: 'i', ɩ: 'i', ǀ: 'l', ɑ: 'a', ɡ: 'g', ʟ: 'l', ɴ: 'n', ʀ: 'r', ꜱ: 's', ᴅ: 'd', ᴇ: 'e', ᴋ: 'k', ᴍ: 'm', ᴏ: 'o', ᴘ: 'p', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ᴢ: 'z', ł: 'l', ø: 'o', đ: 'd', ħ: 'h',
};

const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Hebrew', 'Arabic', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Thai', 'Devanagari', 'Georgian', 'Cherokee'] as const;
const scriptOf = (ch: string): string => {
  if (/[0-9.\-_]/.test(ch)) return 'Common';
  for (const s of SCRIPTS) if (new RegExp(`\\p{Script=${s}}`, 'u').test(ch)) return s;
  return /\p{L}/u.test(ch) ? 'Other' : 'Common';
};

/** The ASCII a character imitates, or '' when it imitates none. */
function skeletonChar(ch: string): string {
  if (CONFUSABLE[ch]) return CONFUSABLE[ch]!;
  const folded = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return /^[\x20-\x7e]+$/.test(folded) ? folded : '';
}

export function skeleton(text: string): string {
  return [...text].map((ch) => skeletonChar(ch) || ch).join('')
    // ASCII tricks that read the same at a glance.
    .replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/0/g, 'o').replace(/[1|]/g, 'l').replace(/(?<=[a-z])5(?=[a-z])/g, 's');
}

const DEFAULT_DOMAINS = 'paypal.com, google.com, gmail.com, apple.com, icloud.com, microsoft.com, outlook.com, office.com, live.com, amazon.com, facebook.com, instagram.com, whatsapp.com, netflix.com, linkedin.com, twitter.com, x.com, github.com, dropbox.com, ebay.com, yahoo.com, binance.com, coinbase.com, stripe.com, wellsfargo.com, chase.com, bankofamerica.com, hsbc.com, barclays.co.uk, dhl.com, fedex.com, ups.com';

function hostOf(line: string): string {
  const trimmed = line.trim();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return new URL(trimmed).hostname ? decodeHost(new URL(trimmed).hostname) : trimmed;
  } catch { /* fall through to treating it as a host */ }
  const host = trimmed.replace(/^[^@\s]*@/, '').replace(/[/?#:].*$/, '');
  return decodeHost(host);
}

function decodeHost(host: string): string {
  return host.split('.').map((label) => {
    if (!/^xn--/i.test(label)) return label;
    try { return punyDecode(label.slice(4).toLowerCase()); } catch { return label; }
  }).join('.');
}

const asciiHost = (host: string) => host.split('.').map((l) => (/^[\x00-\x7f]*$/.test(l) ? l.toLowerCase() : `xn--${punyEncode(l.normalize('NFC').toLowerCase())}`)).join('.');

/** The host as a browser sends it to DNS: UTS #46 mapping (ﬁ → fi, fullwidth → ASCII), then Punycode. */
function dnsHost(host: string): string {
  try {
    const mapped = new URL(`http://${host}`).hostname;
    if (mapped) return mapped;
  } catch { /* not a valid URL host: encode it label by label */ }
  return asciiHost(host);
}

/**
 * The known domain this host imitates, judged on its last labels (the registrable
 * domain), so "login.pаypal.com" and "www.аррӏе.com" count as well as the bare names.
 * A host whose DNS form is the real domain (or a subdomain of it) imitates nothing.
 */
function imitated(host: string, dns: string, knownBySkeleton: Map<string, string>): string | null {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  const dnsLabels = dns.toLowerCase().replace(/\.$/, '').split('.');
  for (let n = Math.min(labels.length, 4); n >= 1; n--) {
    const match = knownBySkeleton.get(skeleton(labels.slice(-n).join('.')));
    if (!match) continue;
    const sent = dnsLabels.length === labels.length ? dnsLabels.slice(-n).join('.') : labels.slice(-n).join('.');
    return sent === match ? null : match;
  }
  return null;
}

export const homoglyphDetector: Engine = {
  id: 'homoglyph-detector',
  params: {
    input: { type: 'text', description: 'Domain names, URLs or email addresses to check, one per line (xn-- Punycode is decoded first).', required: true },
    compareWith: { type: 'text', description: 'Real domains to compare against, separated by commas or new lines. The default list holds banks, shops, mail and social sites often imitated.', default: DEFAULT_DOMAINS },
  },
  run({ input, compareWith }) {
    const lines = String(input).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) throw new ToolError('Type a domain, URL or address to check');
    const known = String(compareWith).split(/[\s,]+/).map((d) => d.trim().toLowerCase()).filter(Boolean);
    const knownBySkeleton = new Map(known.map((d) => [skeleton(d), d]));
    const results = lines.map((line) => {
      const host = hostOf(line);
      const chars = [...host];
      const suspicious = chars.flatMap((ch, i) => {
        const code = ch.codePointAt(0)!;
        if (code < 0x80) return [];
        const looksLike = skeletonChar(ch);
        return [{ position: i + 1, char: ch, codePoint: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`, script: scriptOf(ch), looksLike: looksLike || null }];
      });
      const labels = host.split('.').map((label) => {
        const scripts = [...new Set([...label].map(scriptOf).filter((s) => s !== 'Common'))];
        return { label, scripts, mixed: scripts.length > 1 };
      });
      const skel = skeleton(host.toLowerCase());
      let punycode = host;
      try { punycode = dnsHost(host); } catch { /* leave as typed */ }
      const imitates = imitated(host, punycode, knownBySkeleton);
      const verdict = imitates ? `IMITATES ${imitates}` : labels.some((l) => l.mixed) ? 'SUSPICIOUS: mixes scripts within a label' : suspicious.some((s) => s.looksLike) ? 'CAUTION: contains look-alike characters' : suspicious.length ? 'non-Latin characters, no look-alikes found' : 'plain ASCII';
      return { input: line, host, punycode, skeleton: skel, verdict, imitates, mixedScripts: labels.filter((l) => l.mixed).map((l) => ({ label: l.label, scripts: l.scripts })), characters: suspicious };
    });
    const text = results.map((r) => [
      `${r.input}: ${r.verdict}`,
      r.punycode !== r.host ? `  as sent to DNS: ${r.punycode}` : '',
      r.skeleton !== r.host.toLowerCase() ? `  reads as: ${r.skeleton}` : '',
      ...r.mixedScripts.map((m) => `  label "${m.label}" mixes ${m.scripts.join(' and ')}`),
      ...r.characters.map((c) => `  ${c.position}: "${c.char}" ${c.codePoint} ${c.script}${c.looksLike ? `, looks like "${c.looksLike}"` : ''}`),
    ].filter(Boolean).join('\n')).join('\n\n');
    return { text, data: { results } };
  },
};
