import { ToolError, type Engine } from '../../registry.ts';
import { codePoints } from '../extremes.ts';

// Punycode (RFC 3492) and the xn-- labels of internationalised domain names (IDNA, RFC 5890/5891).

const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;
const MAX_INT = 0x7fffffff;

function adapt(delta: number, points: number, first: boolean): number {
  delta = first ? Math.floor(delta / DAMP) : delta >> 1;
  delta += Math.floor(delta / points);
  let k = 0;
  while (delta > ((BASE - T_MIN) * T_MAX) >> 1) {
    delta = Math.floor(delta / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * delta) / (delta + SKEW));
}

const digit = (d: number) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);

function digitValue(ch: number): number {
  if (ch >= 48 && ch <= 57) return ch - 22;
  if (ch >= 65 && ch <= 90) return ch - 65;
  if (ch >= 97 && ch <= 122) return ch - 97;
  return BASE;
}

export function punyEncode(input: string): string {
  const points = Array.from(input, (ch) => ch.codePointAt(0)!);
  let output = points.filter((c) => c < 0x80).map((c) => String.fromCharCode(c)).join('');
  const basic = output.length;
  let handled = basic;
  if (basic > 0) output += '-';
  let n = INITIAL_N;
  let delta = 0;
  let bias = INITIAL_BIAS;
  while (handled < points.length) {
    const m = Math.min(...points.filter((c) => c >= n));
    if (m - n > Math.floor((MAX_INT - delta) / (handled + 1))) throw new ToolError('Punycode overflow');
    delta += (m - n) * (handled + 1);
    n = m;
    for (const c of points) {
      if (c < n && ++delta > MAX_INT) throw new ToolError('Punycode overflow');
      if (c === n) {
        let q = delta;
        for (let k = BASE; ; k += BASE) {
          const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
          if (q < t) break;
          output += digit(t + ((q - t) % (BASE - t)));
          q = Math.floor((q - t) / (BASE - t));
        }
        output += digit(q);
        bias = adapt(delta, handled + 1, handled === basic);
        delta = 0;
        handled++;
      }
    }
    delta++;
    n++;
  }
  return output;
}

export function punyDecode(input: string): string {
  const output: number[] = [];
  const dash = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(dash, 0); j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) throw new ToolError(`"${input}" is not Punycode: the part before the last "-" must be ASCII`);
    output.push(c);
  }
  let n = INITIAL_N;
  let bias = INITIAL_BIAS;
  let i = 0;
  for (let pos = dash > 0 ? dash + 1 : 0; pos < input.length;) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (pos >= input.length) throw new ToolError(`"${input}" is not valid Punycode: it ends in the middle of a number`);
      const d = digitValue(input.charCodeAt(pos++));
      if (d >= BASE) throw new ToolError(`"${input}" is not valid Punycode: "${input[pos - 1]}" is not a letter or digit`);
      if (d > Math.floor((MAX_INT - i) / w)) throw new ToolError('Punycode overflow');
      i += d * w;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (d < t) break;
      w *= BASE - t;
    }
    bias = adapt(i - oldi, output.length + 1, oldi === 0);
    n += Math.floor(i / (output.length + 1));
    i %= output.length + 1;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new ToolError(`"${input}" decodes to an invalid code point`);
    output.splice(i++, 0, n);
  }
  return codePoints(output);
}

const DOTS = /[.。．｡]/;
const ASCII = /^[\x00-\x7f]*$/;

/**
 * UTS #46 mapping of one label (case folding, NFKC, dropped characters such as soft hyphens), done by the URL
 * parser, which applies it the same way in Node and in browsers. ".invalid" keeps a numeric label from being
 * read as an IPv4 address.
 */
function mapLabel(label: string): string {
  let host: string;
  try {
    host = new URL(`http://${label}.invalid/`).hostname;
  } catch {
    throw new ToolError(`"${label}" has a character a host name cannot have (such as a space, %, /, ? or #)`);
  }
  const mapped = host.slice(0, -'.invalid'.length);
  if (mapped === '') throw new ToolError(`"${label}" has only characters that are dropped from host names, so the label is empty`);
  if (mapped.includes('.')) throw new ToolError(`"${label}" has a character that stands for a dot (such as ⒈), so it is not one label`);
  return mapped;
}

function labelToAscii(label: string): string {
  if (/^xn--/i.test(label)) {
    labelToUnicode(label); // check it is valid Punycode
    return label.toLowerCase();
  }
  if (ASCII.test(label) && !/[%\s/?#@:]/.test(label)) return label.toLowerCase();
  return mapLabel(label);
}

function labelToUnicode(label: string): string {
  if (!/^xn--/i.test(label)) {
    if (ASCII.test(label)) return label.toLowerCase();
    const ascii = labelToAscii(label);
    return /^xn--/.test(ascii) ? labelToUnicode(ascii) : ascii;
  }
  const body = label.slice(4).toLowerCase();
  const unicode = punyDecode(body);
  if (punyEncode(unicode) !== body || ASCII.test(unicode)) throw new ToolError(`"${label}" is not a valid IDNA label: it does not round-trip to the same Punycode`);
  if (/[\p{C}\p{Z}]/u.test(unicode)) throw new ToolError(`"${label}" is not a valid IDNA label: it decodes to control, format or space characters`);
  // A label a browser would map to something else (ﬁ to fi, capitals to small letters) is never registered.
  let mapped: string;
  try { mapped = mapLabel(unicode); } catch { mapped = ''; }
  if (mapped !== `xn--${body}`) throw new ToolError(`"${label}" is not a valid IDNA label: it decodes to "${unicode}", which browsers turn into ${mapped && !mapped.startsWith('xn--') ? `"${mapped}"` : 'something else'}`);
  return unicode;
}

function convertDomain(domain: string, toAscii: boolean): { output: string; labels: string[]; encoded: number } {
  const labels = domain.split(DOTS);
  let encoded = 0;
  const converted = labels.map((label, index) => {
    if (label === '') {
      if (index === labels.length - 1 && labels.length > 1) return '';
      throw new ToolError(`"${domain}" has an empty label (two dots in a row, or a leading dot)`);
    }
    if (/^xn--/i.test(label)) encoded++;
    const out = toAscii ? labelToAscii(label) : labelToUnicode(label);
    const ascii = toAscii ? out : labelToAscii(out);
    if (ascii.length > 63) throw new ToolError(`The label "${label}" is ${ascii.length} characters as ASCII; DNS allows at most 63`);
    return out;
  });
  const output = converted.join('.');
  return { output, labels: converted.filter(Boolean), encoded };
}

/** A domain name in its ASCII (xn--) form, after UTS #46 mapping; throws a ToolError when it cannot be one. */
export function domainToAscii(domain: string): string {
  return convertDomain(domain, true).output;
}

/**
 * Splits a line into the host and what stays as typed around it: a URL's scheme, user and port, path,
 * query and fragment, or an email address's local part.
 */
function splitHost(line: string): { before: string; host: string; after: string } {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)?([^/?#\\]*)([\s\S]*)$/.exec(line)!;
  const authority = m[2]!;
  const at = authority.lastIndexOf('@');
  let host = authority.slice(at + 1);
  let port = '';
  const colon = /:\d*$/.exec(host);
  if (colon && !host.startsWith('[')) { port = colon[0]; host = host.slice(0, colon.index); }
  return { before: (m[1] ?? '') + authority.slice(0, at + 1), host, after: port + m[3]! };
}

export const punycode: Engine = {
  id: 'punycode',
  params: {
    input: { type: 'text', description: 'Domain names, email addresses or URLs, one per line, such as münchen.de or https://xn--mnchen-3ya.de/karte. In a URL only the host is converted; the rest stays as typed.', required: true },
    direction: { type: 'enum', values: ['to-ascii', 'to-unicode'], description: 'to-ascii writes non-ASCII labels as xn-- Punycode, after the same mapping browsers apply (UTS #46: capitals to small letters, ﬁ to fi, full-width letters to plain ones); to-unicode turns xn-- labels back into Unicode.', default: 'to-ascii' },
    raw: { type: 'boolean', description: 'Convert the whole input as one raw Punycode string (RFC 3492), with no xn-- prefix and no splitting at dots.', default: false },
  },
  run({ input, direction, raw }) {
    const toAscii = direction === 'to-ascii';
    if (raw) {
      const text = toAscii ? punyEncode(input) : punyDecode(input.trim());
      return { text, data: { output: text } };
    }
    const lines = (input as string).split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) throw new ToolError('input is empty; give a domain name such as münchen.de');
    let encoded = 0;
    const results = lines.map((line) => {
      const { before, host, after } = splitHost(line);
      if (host === '') throw new ToolError(`"${line}" has no host name to convert`);
      // An IPv6 address in brackets has nothing to convert.
      if (host.startsWith('[')) return { input: line, output: line };
      const result = convertDomain(host, toAscii);
      encoded += result.encoded;
      if (toAscii && result.output.replace(/\.$/, '').length > 253) throw new ToolError(`"${host}" is longer than the 253 characters DNS allows`);
      return { input: line, output: before + result.output + after };
    });
    const note = !toAscii && encoded === 0 ? 'No label starts with xn--, so there was no Punycode to convert; the names are only written in small letters.' : undefined;
    return { text: results.map((r) => r.output).join('\n'), data: { results }, ...(note ? { note } : {}) };
  },
};
