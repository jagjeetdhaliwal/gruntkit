import { ToolError, type Engine } from '../../registry.ts';

// The 252 named character references of HTML 4, plus &apos;. Values are the HTML5 ones.
const LATIN1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const GREEK_UPPER = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ');
const GREEK_LOWER = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'.split(' ');
const OTHER: Record<string, number> = {
  quot: 34, amp: 38, apos: 39, lt: 60, gt: 62,
  OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732,
  thetasym: 977, upsih: 978, piv: 982,
  ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212,
  lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226,
  hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, oline: 8254, frasl: 8260, euro: 8364,
  image: 8465, weierp: 8472, real: 8476, trade: 8482, alefsym: 8501,
  larr: 8592, uarr: 8593, rarr: 8594, darr: 8595, harr: 8596, crarr: 8629, lArr: 8656, uArr: 8657, rArr: 8658, dArr: 8659, hArr: 8660,
  forall: 8704, part: 8706, exist: 8707, empty: 8709, nabla: 8711, isin: 8712, notin: 8713, ni: 8715, prod: 8719, sum: 8721,
  minus: 8722, lowast: 8727, radic: 8730, prop: 8733, infin: 8734, ang: 8736, and: 8743, or: 8744, cap: 8745, cup: 8746, int: 8747,
  there4: 8756, sim: 8764, cong: 8773, asymp: 8776, ne: 8800, equiv: 8801, le: 8804, ge: 8805, sub: 8834, sup: 8835, nsub: 8836,
  sube: 8838, supe: 8839, oplus: 8853, otimes: 8855, perp: 8869, sdot: 8901, lceil: 8968, rceil: 8969, lfloor: 8970, rfloor: 8971,
  lang: 0x27e8, rang: 0x27e9, loz: 9674, spades: 9824, clubs: 9827, hearts: 9829, diams: 9830,
};

const NAMED = new Map<string, number>(Object.entries(OTHER));
LATIN1.forEach((name, i) => NAMED.set(name, 160 + i));
GREEK_UPPER.forEach((name, i) => { if (name !== '-') NAMED.set(name, 913 + i); });
GREEK_LOWER.forEach((name, i) => NAMED.set(name, 945 + i));

const BY_CODE = new Map<number, string>();
for (const [name, code] of NAMED) if (!BY_CODE.has(code)) BY_CODE.set(code, name);

// Numeric references 0x80-0x9F are read as Windows-1252, as the HTML standard requires.
const C1: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030,
  0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022,
  0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};

function numeric(value: number): string {
  if (!(value > 0 && value <= 0x10ffff) || (value >= 0xd800 && value <= 0xdfff)) return '�';
  return String.fromCodePoint(C1[value] ?? value);
}

const BASIC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const REFERENCE = /&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z][a-zA-Z0-9]*));/g;

let html5: Map<string, string> | undefined;
/** The names HTML5 adds, loaded the first time a name outside HTML 4 is met. */
async function html5Names(): Promise<Map<string, string>> {
  if (!html5) {
    const { HTML5_ONLY } = await import('./html5-entities.ts');
    html5 = new Map(HTML5_ONLY.split(' ').map((entry) => {
      const [name, codes] = entry.split('=') as [string, string];
      return [name, String.fromCodePoint(...codes.split('.').map((hex) => parseInt(hex, 16)))];
    }));
  }
  return html5;
}

export const htmlEntities: Engine = {
  id: 'html-entities',
  params: {
    input: { type: 'text', description: 'For encode, the text to escape for HTML; for decode, HTML text whose character references should be decoded.', required: true },
    direction: { type: 'enum', values: ['encode', 'decode'], description: 'Encode or decode.', required: true },
    nonAscii: {
      type: 'enum', values: ['keep', 'named', 'numeric'], default: 'keep',
      description: 'Encoding only: keep non-ASCII characters as they are, or write them as named references where an HTML 4 name exists (hex otherwise), or always as hex references. Named references are HTML only: with markup "xml" they are written as hex references.',
    },
    markup: {
      type: 'enum', values: ['html', 'xml'], default: 'html',
      description: 'Encoding only: html, or xml, which defines only the five names &amp; &lt; &gt; &quot; &apos;, so every other character is written as a numeric reference (an XML parser rejects &eacute; or &copy;).',
    },
  },
  async run({ input, direction, nonAscii, markup }) {
    if (direction === 'encode') {
      // XML knows no names beyond its five, so "named" falls back to hex references there.
      const named = nonAscii === 'named' && markup !== 'xml';
      let unnamed = 0;
      const text = (input as string).replace(/[&<>"']|[^\x00-\x7f]/gu, (ch) => {
        if (BASIC[ch]) return BASIC[ch];
        if (nonAscii === 'keep') return ch;
        const code = ch.codePointAt(0)!;
        const name = named ? BY_CODE.get(code) : undefined;
        if (!name && nonAscii === 'named' && BY_CODE.has(code)) unnamed++;
        return name ? `&${name};` : `&#x${code.toString(16).toUpperCase()};`;
      });
      const note = unnamed ? `Written as hex references, not names such as &eacute;: those are HTML names, which XML does not define (it has only &amp; &lt; &gt; &quot; &apos;).` : undefined;
      return { text, ...(note ? { note } : {}) };
    }
    const unknown = new Set<string>();
    const more = [...(input as string).matchAll(REFERENCE)].some((m) => m[3] !== undefined && !NAMED.has(m[3])) ? await html5Names() : undefined;
    const text = (input as string).replace(REFERENCE, (match, hex?: string, dec?: string, name?: string) => {
      if (hex !== undefined) return numeric(hex.length > 8 ? Infinity : parseInt(hex, 16));
      if (dec !== undefined) return numeric(dec.length > 10 ? Infinity : parseInt(dec, 10));
      const code = NAMED.get(name!);
      if (code !== undefined) return String.fromCodePoint(code);
      const value = more?.get(name!);
      if (value !== undefined) return value;
      unknown.add(match);
      return match;
    });
    const list = [...unknown];
    const note = list.length ? `Not decoded, as no HTML character reference has ${list.length === 1 ? 'this name' : 'these names'}: ${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}.` : undefined;
    return { text, data: { text, unknownReferences: list }, ...(note ? { note } : {}) };
  },
};
