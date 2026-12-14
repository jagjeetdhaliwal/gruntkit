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
  А: 'a', В: 'b', Е: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', Х: 'x', Ѕ: 's', І: 'i', Ј: 'j', Ү: 'y', Ԁ: 'd', Ԍ: 'g', ԍ: 'g', Ԛ: 'q', Ԝ: 'w', Ӏ: 'l',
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

// Characters that draw nothing. Browsers drop most of them from a host name, so "ex\u200Bample.com"
// opens example.com while not matching it as text: a classic way to slip past a filter.
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\p{Cf}]/u;
const INVISIBLE_NAMES: Record<number, string> = {
  0x00ad: 'soft hyphen', 0x200b: 'zero-width space', 0x200c: 'zero-width non-joiner', 0x200d: 'zero-width joiner',
  0x200e: 'left-to-right mark', 0x200f: 'right-to-left mark', 0x2060: 'word joiner', 0xfeff: 'zero-width no-break space',
  0x202a: 'bidi embedding', 0x202b: 'bidi embedding', 0x202c: 'bidi pop', 0x202d: 'bidi override', 0x202e: 'right-to-left override',
  0x2066: 'bidi isolate', 0x2067: 'bidi isolate', 0x2068: 'bidi isolate', 0x2069: 'bidi isolate',
};
const invisibleName = (ch: string) => INVISIBLE_NAMES[ch.codePointAt(0)!] ?? 'invisible formatting character';

// Latin letters with a stroke: ordinary letters in Polish, Danish, Croatian, Maltese, though they also stand in for ASCII.
const STROKED = new Set(['ł', 'ø', 'đ', 'ħ']);

/** A Latin letter that is a plain ASCII letter plus accents (ü, é, ñ) or a stroke: normal in many languages. */
const accented = (ch: string) => STROKED.has(ch.toLowerCase()) || (scriptOf(ch) === 'Latin' && !CONFUSABLE[ch] && /^[a-z]$/i.test(ch.normalize('NFD').replace(/\p{M}/gu, '')));

/** The ASCII a character imitates, or '' when it imitates none. */
function skeletonChar(ch: string): string {
  if (CONFUSABLE[ch]) return CONFUSABLE[ch]!;
  const folded = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return /^[\x20-\x7e]+$/.test(folded) ? folded : '';
}

export function skeleton(text: string): string {
  return [...text].filter((ch) => !INVISIBLE.test(ch)).map((ch) => skeletonChar(ch) || ch).join('')
    // ASCII tricks that read the same at a glance.
    .replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/0/g, 'o').replace(/[1|]/g, 'l').replace(/(?<=[a-z])5(?=[a-z])/g, 's');
}

/** A character outside ASCII in the host: `invisible` names one that draws nothing; `accented` marks ü, é, ł. */
interface CharInfo { position: number; char: string; codePoint: string; script: string; looksLike: string | null; invisible?: string; accented?: boolean }

/** The ASCII swaps (digit for letter and the like) a label uses, as "1 for l". */
function asciiTricks(label: string): string[] {
  return ([[/rn/, 'rn for m'], [/vv/, 'vv for w'], [/0/, '0 for o'], [/[1|]/, '1 for l'], [/[a-z]5[a-z]/, '5 for s']] as const)
    .filter(([pattern]) => pattern.test(label)).map(([, said]) => said);
}

/**
 * A known name hidden in a longer label by look-alikes ("paypa1-support" holds "paypal"): only when the
 * name appears after reading the look-alikes and not before, so "paypal-support" itself is not flagged.
 */
function resembled(host: string, dns: string, known: string[]): { domain: string; label: string } | null {
  for (const label of host.toLowerCase().split('.')) {
    const read = skeleton(label);
    if (read === label) continue;
    for (const domain of known) {
      const name = domain.split('.')[0]!;
      // A host that DNS maps to the real site (fullwidth letters) goes there; it imitates nothing.
      if (dns === domain || dns.endsWith(`.${domain}`)) continue;
      if (name.length >= 4 && read.includes(name) && !label.includes(name)) return { domain, label };
    }
  }
  return null;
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
      const suspicious = chars.flatMap((ch, i): CharInfo[] => {
        const code = ch.codePointAt(0)!;
        if (code < 0x80) return [];
        const codePoint = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
        if (INVISIBLE.test(ch)) return [{ position: i + 1, char: ch, codePoint, script: 'Common', looksLike: null, invisible: invisibleName(ch) }];
        const looksLike = skeletonChar(ch);
        return [{ position: i + 1, char: ch, codePoint, script: scriptOf(ch), looksLike: looksLike || null, ...(accented(ch) ? { accented: true } : {}) }];
      });
      const invisible = suspicious.filter((c) => c.invisible);
      const labels = host.split('.').map((label) => {
        const scripts = [...new Set([...label].map(scriptOf).filter((s) => s !== 'Common'))];
        return { label, scripts, mixed: scripts.length > 1 };
      });
      const skel = skeleton(host.toLowerCase());
      let punycode = host;
      try { punycode = dnsHost(host); } catch { /* leave as typed */ }
      const imitates = imitated(host, punycode, knownBySkeleton);
      const resembles = imitates ? null : resembled(host, punycode.toLowerCase(), known);
      const visible = suspicious.filter((c) => !c.invisible);
      const lookAlikes = visible.filter((c) => c.looksLike && !c.accented);
      const verdict = invisible.length
        ? `DANGER: contains ${invisible.length === 1 ? `an invisible character (${invisibleName(invisible[0]!.char)}) at position ${invisible[0]!.position}` : `${invisible.length} invisible characters`}; browsers drop it, so this is ${skel} in disguise${imitates ? `, and it IMITATES ${imitates}` : ''}`
        : imitates ? `IMITATES ${imitates}`
        : labels.some((l) => l.mixed) ? 'SUSPICIOUS: mixes scripts within a label'
        : resembles ? `CHECK: resembles ${resembles.domain} (${asciiTricks(resembles.label).join(', ') || 'look-alike characters'})`
        : lookAlikes.length ? 'CAUTION: contains look-alike characters'
        : visible.length && visible.every((c) => c.accented) ? 'accented letters (normal in many languages); no known site imitated'
        : visible.length ? 'non-Latin characters, no look-alikes found' : 'plain ASCII';
      return { input: line, host, punycode, skeleton: skel, verdict, imitates, resembles: resembles?.domain ?? null, invisible: invisible.length, mixedScripts: labels.filter((l) => l.mixed).map((l) => ({ label: l.label, scripts: l.scripts })), characters: suspicious };
    });
    const text = results.map((r) => [
      `${r.input}: ${r.verdict}`,
      r.punycode !== r.host ? `  as sent to DNS: ${r.punycode}` : '',
      r.skeleton !== r.host.toLowerCase() ? `  reads as: ${r.skeleton}` : '',
      ...r.mixedScripts.map((m) => `  label "${m.label}" mixes ${m.scripts.join(' and ')}`),
      ...r.characters.map((c) => c.invisible ? `  ${c.position}: ${c.codePoint} ${c.invisible} (invisible)` : `  ${c.position}: "${c.char}" ${c.codePoint} ${c.script}${c.looksLike ? `, looks like "${c.looksLike}"` : ''}`),
    ].filter(Boolean).join('\n')).join('\n\n');
    return { text, data: { results } };
  },
};
