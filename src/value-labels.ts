// How a choice's value reads in a web form's drop-down. Agents, the command line, catalog.json, llms.txt and the
// options list on a built page use the value itself; only the list shows these labels.
import { paperLabel } from './paper.ts';
import type { Param } from './registry.ts';

/**
 * Words written one fixed way: acronyms, file formats, units, brands. A word found here is used as it stands,
 * also at the start of a label (cm stays "cm", not "Cm").
 */
const WORDS: Record<string, string> = {
  // Files and formats.
  png: 'PNG', jpeg: 'JPEG', jpg: 'JPG', webp: 'WebP', avif: 'AVIF', gif: 'GIF', apng: 'APNG', bmp: 'BMP', tiff: 'TIFF', tif: 'TIFF',
  ico: 'ICO', svg: 'SVG', pdf: 'PDF', csv: 'CSV', tsv: 'TSV', json: 'JSON', jsonl: 'JSON Lines', ndjson: 'NDJSON', yaml: 'YAML',
  yml: 'YAML', toml: 'TOML', ini: 'INI', xml: 'XML', html: 'HTML', xhtml: 'XHTML', css: 'CSS', scss: 'SCSS', sass: 'Sass', jsx: 'JSX',
  tsx: 'TSX', md: 'Markdown', mp4: 'MP4', mp3: 'MP3', wav: 'WAV', flac: 'FLAC', ogg: 'Ogg', opus: 'Opus', m4a: 'M4A', aac: 'AAC',
  webm: 'WebM', mov: 'MOV', mkv: 'MKV', avi: 'AVI', docx: 'Word (DOCX)', xlsx: 'Excel (XLSX)', pptx: 'PowerPoint (PPTX)', odt: 'ODT',
  ods: 'ODS', odp: 'ODP', rtf: 'RTF', epub: 'EPUB', fb2: 'FB2', ipynb: 'Jupyter notebook', latex: 'LaTeX', typst: 'Typst',
  rst: 'reStructuredText', asciidoc: 'AsciiDoc', mediawiki: 'MediaWiki', dokuwiki: 'DokuWiki', tikiwiki: 'TikiWiki', twiki: 'TWiki',
  xwiki: 'XWiki', zimwiki: 'ZimWiki', vimwiki: 'Vimwiki', commonmark: 'CommonMark', gfm: 'GitHub Markdown', bbcode: 'BBCode',
  docbook: 'DocBook', jats: 'JATS', tei: 'TEI', opml: 'OPML', icml: 'ICML', texinfo: 'Texinfo', revealjs: 'reveal.js',
  beamer: 'Beamer', gpx: 'GPX', kml: 'KML', kmz: 'KMZ', geojson: 'GeoJSON', stl: 'STL', obj: 'OBJ', glb: 'GLB', ply: 'PLY',
  ttf: 'TTF', otf: 'OTF', woff: 'WOFF', woff2: 'WOFF2', ics: 'ICS', vcf: 'VCF', srt: 'SRT', vtt: 'WebVTT', ass: 'ASS', ssa: 'SSA',
  sbv: 'SBV', ttml: 'TTML', scc: 'SCC', eml: 'EML', cbz: 'CBZ', zip: 'ZIP', tar: 'TAR', gzip: 'gzip', lzw: 'LZW', msgpack: 'MessagePack',
  cbor: 'CBOR', bson: 'BSON', sql: 'SQL', rgb: 'RGB', rgba: 'RGBA', hsl: 'HSL', hsv: 'HSV', cmyk: 'CMYK', oklab: 'OKLab',
  oklch: 'OKLCH', srgb: 'sRGB', bw: 'Black and white',
  // Encodings, hashes, keys and codes.
  url: 'URL', uri: 'URI', utf8: 'UTF-8', utf16: 'UTF-16', ascii: 'ASCII', unicode: 'Unicode', base64: 'Base64', base64url: 'Base64url',
  base32: 'Base32', base58: 'Base58', base45: 'Base45', ascii85: 'Ascii85', z85: 'Z85', md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256',
  sha384: 'SHA-384', sha512: 'SHA-512', crc: 'CRC', hmac: 'HMAC', aes: 'AES', rsa: 'RSA', ecdsa: 'ECDSA', ed25519: 'Ed25519',
  curve25519: 'Curve25519', pkcs1: 'PKCS #1', pkcs8: 'PKCS #8', bcrypt: 'bcrypt', argon2id: 'Argon2id', argon2i: 'Argon2i',
  argon2d: 'Argon2d', pgp: 'PGP', totp: 'TOTP', hotp: 'HOTP', jwt: 'JWT', uuid: 'UUID', ulid: 'ULID', ksuid: 'KSUID', nfc: 'NFC',
  nfd: 'NFD', nfkc: 'NFKC', nfkd: 'NFKD', ean13: 'EAN-13', ean8: 'EAN-8', upca: 'UPC-A', code39: 'Code 39', code128: 'Code 128',
  itf: 'ITF', qr: 'QR', e164: 'E.164', rfc3966: 'RFC 3966', rfc4180: 'RFC 4180', icao: 'ICAO', iso: 'ISO', wpa: 'WPA', wep: 'WEP',
  // Places, bodies and brands.
  us: 'US', uk: 'UK', eu: 'EU', un: 'UN', usa: 'USA', ni: 'NI', irs: 'IRS', hmrc: 'HMRC', gcse: 'GCSE', cbse: 'CBSE', aicte: 'AICTE',
  ipf: 'IPF', ivf: 'IVF', og: 'OG', youtube: 'YouTube', linkedin: 'LinkedIn', tiktok: 'TikTok', github: 'GitHub', gitlab: 'GitLab',
  facebook: 'Facebook', instagram: 'Instagram', pinterest: 'Pinterest', whatsapp: 'WhatsApp', macos: 'macOS', ios: 'iOS',
  ipad: 'iPad', iphone: 'iPhone', mysql: 'MySQL', postgresql: 'PostgreSQL', sqlite: 'SQLite', sqlserver: 'SQL Server',
  mariadb: 'MariaDB', mongodb: 'MongoDB', javascript: 'JavaScript', typescript: 'TypeScript', js: 'JS', ts: 'TS', php: 'PHP',
  csharp: 'C#', cpp: 'C++', httpie: 'HTTPie', curl: 'curl', nginx: 'nginx', wcag: 'WCAG', wcag2: 'WCAG 2', apca: 'APCA', aa: 'AA',
  aaa: 'AAA', gmail: 'Gmail', ai: 'AI', api: 'API', id: 'ID', ip: 'IP', tcp: 'TCP', udp: 'UDP', http: 'HTTP', https: 'HTTPS',
  dns: 'DNS', ui: 'UI', os: 'OS', cpu: 'CPU', gpu: 'GPU', tv: 'TV', ev: 'EV', faq: 'FAQ', pc: 'PC', mpg: 'mpg', mph: 'mph',
  cgpa: 'CGPA', apr: 'APR', apy: 'APY', rda: 'RDA', pss: 'PSS', apa: 'APA', mla: 'MLA', esnext: 'ESNext', lf: 'LF', crlf: 'CRLF',
  cr: 'CR', dc: 'DC', ac: 'AC', zipcrypto: 'ZipCrypto', rref: 'RREF', cmu: 'CMU', tshirt: 'T-shirt', t2t: 'txt2tags', ci: 'CI',
  xor: 'XOR', vigenere: 'Vigenère', aeropress: 'AeroPress', mdy: 'Month/day/year', dmy: 'Day/month/year',
  // Units: as they are written, never capitalised.
  mm: 'mm', cm: 'cm', m: 'm', km: 'km', in: 'in', ft: 'ft', yd: 'yd', mi: 'mi', nmi: 'nmi', px: 'px', pt: 'pt', em: 'em', rem: 'rem',
  vw: 'vw', vh: 'vh', vmin: 'vmin', vmax: 'vmax', deg: 'deg', rad: 'rad', turn: 'turn', mg: 'mg', g: 'g', kg: 'kg', lb: 'lb', oz: 'oz',
  ml: 'mL', l: 'L', gal: 'gal', tsp: 'tsp', tbsp: 'tbsp', floz: 'fl oz', ms: 'ms', s: 's', h: 'h', hz: 'Hz', khz: 'kHz', kb: 'KB',
  mb: 'MB', gb: 'GB', kwh: 'kWh', kw: 'kW', wh: 'Wh', hp: 'hp', psi: 'psi', mbar: 'mbar', fps: 'fps', t: 't', kpa: 'kPa', pa: 'Pa',
  atm: 'atm', torr: 'Torr', m2: 'm²', m3: 'm³', cm3: 'cm³', ft2: 'ft²', ft3: 'ft³', in3: 'in³', dm3: 'dm³',
};

/** Values read as a whole (a word of one may mean something else on its own). */
const WHOLE: Record<string, string> = {
  'utf-8': 'UTF-8', 'utf-16le': 'UTF-16LE', 'utf-16be': 'UTF-16BE', 'iso-8859-1': 'ISO-8859-1', 'iso-8859-2': 'ISO-8859-2',
  'iso-8859-15': 'ISO-8859-15', 'iso-2022-jp': 'ISO-2022-JP', 'windows-1250': 'Windows-1250', 'windows-1251': 'Windows-1251',
  'windows-1252': 'Windows-1252', 'windows-1253': 'Windows-1253', 'windows-1254': 'Windows-1254', 'windows-1255': 'Windows-1255',
  'windows-1256': 'Windows-1256', shift_jis: 'Shift_JIS', 'euc-jp': 'EUC-JP', 'euc-kr': 'EUC-KR', 'koi8-r': 'KOI8-R', ibm866: 'IBM866',
  gbk: 'GBK', gb18030: 'GB18030', big5: 'Big5', macintosh: 'Macintosh',
  'a-z': 'A to Z', 'aes-256': 'AES-256', 'aes-128': 'AES-128', 'rsa-2048': 'RSA-2048', 'rsa-3072': 'RSA-3072',
  'rsa-4096': 'RSA-4096', 'ecdsa-p256': 'ECDSA P-256', 'ecdsa-p384': 'ECDSA P-384',
  'l-per-100km': 'L/100 km', 'km-per-l': 'km/L', 'mi-per-l': 'mi/L', 'mpg-us': 'mpg (US gallon)',
  'mpg-uk': 'mpg (UK gallon)', 'two-sided': 'Two-sided', 'two-tailed': 'Two-tailed',
  markdown_strict: 'Markdown (strict)', 'stl-ascii': 'STL (text)', 'docker-run': 'docker run', asc: 'Ascending',
  desc: 'Descending', 'srgb-linear': 'Linear sRGB', 'non-metro': 'Non-metro', 'non-residential': 'Non-residential',
  'sans-serif': 'Sans-serif', 'zero-width-space': 'Zero-width space', 'no-break-space': 'No-break space', 'em-space': 'Em space',
  'en-quad': 'En quad', 'single-phase': 'Single-phase', 'three-phase': 'Three-phase', 'lb-ft': 'lb-ft', 'yyyy-mm-dd': 'yyyy-mm-dd',
  'floyd-steinberg': 'Floyd–Steinberg', 'set-cookie': 'Set-Cookie', 'all-purpose-flour': 'All-purpose flour',
  'whole-wheat-flour': 'Whole-wheat flour', 'brown-sugar-packed': 'Brown sugar (packed)', 'white-rice-uncooked': 'White rice (uncooked)',
  'letters-digits': 'Letters and digits', 'only-a': 'Only in A', 'only-b': 'Only in B', reencode: 'Re-encode', org: 'Org mode',
  man: 'man page', 'curve-asymmetric': 'Asymmetric curve', 'pour-over': 'Pour-over',
  semiannually: 'Semi-annually',
  'email-phone': 'Email or phone', 'up-left': 'Up and left', 'up-right': 'Up and right', 'down-left': 'Down and left',
  'down-right': 'Down and right', premajor: 'Pre-major', preminor: 'Pre-minor', prepatch: 'Pre-patch', prerelease: 'Pre-release',
  // Shapes of a picture, named the way the platforms name them.
  '1:1': '1:1 (square)', '16:9': '16:9 (widescreen)', '9:16': '9:16 (vertical)', '4:5': '4:5 (portrait)', '3:4': '3:4 (portrait)',
  '4:3': '4:3 (landscape)', '3:2': '3:2 (landscape)', '2:3': '2:3 (portrait)',
};

/** Words that start with a fixed form and carry a number after it: es2020, b5, uuidv7, p256, 5mph. */
const PATTERNS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^es(\d+)$/, (m) => `ES${m[1]}`],
  [/^([abc])(\d{1,2})$/, (m) => `${m[1]!.toUpperCase()}${m[2]}`],
  [/^uuidv(\d)$/, (m) => `UUIDv${m[1]}`],
  [/^p(256|384|521)$/, (m) => `P-${m[1]}`],
  [/^utf(\d+)$/, (m) => `UTF-${m[1]}`],
  // A number with its unit run on: 5mph, 100km.
  [/^(\d+(?:\.\d+)?)(mph|km|mi|kg|lb|mm|cm|ms|kb|mb|gb|kwh)$/, (m) => `${m[1]} ${WORDS[m[2]!]}`],
];

/** One word of a value: fixed forms as they are written, single letters as capitals, the rest as written. */
function word(part: string): { text: string; fixed: boolean } {
  const known = Object.hasOwn(WORDS, part) ? WORDS[part] : undefined;
  if (known !== undefined) return { text: known, fixed: true };
  for (const [pattern, make] of PATTERNS) {
    const m = pattern.exec(part);
    if (m) return { text: make(m), fixed: true };
  }
  if (/^[a-z]$/.test(part)) return { text: part.toUpperCase(), fixed: true };
  // A word mixing letters and digits (5mph, 4x8, 32f) is a code: kept as it is.
  return { text: part, fixed: /\d/.test(part) };
}

/**
 * A readable label for a choice's value, when the tool gives none: words split on - and _, the first one
 * capitalised, acronyms, formats, units and brands written their usual way ("instagram-portrait" is "Instagram
 * portrait", "webp" is "WebP", "cm" stays "cm"), a paper size with its size ("A4 (210 × 297 mm)"), a picture shape
 * with its name ("1:1 (square)"). Any other value that already has capitals, or holds anything but small letters,
 * digits, - and _ ("SHA-256", "en-US", "kg/m3", "dd/mm/yyyy"), is written the way its author meant and is kept.
 * A hyphen after a number stays ("2025-26", "75-ball").
 */
export function defaultValueLabel(value: string): string {
  if (value === '') return '(leave out)';
  const whole = (Object.hasOwn(WHOLE, value) ? WHOLE[value] : undefined) ?? paperLabel(value);
  if (whole !== undefined) return whole;
  if (!/^[a-z0-9_-]+$/.test(value) || /^[\d_-]+$/.test(value)) return value;
  const parts = value.split(/([-_])/);
  let out = '';
  let first = true;
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i]!;
    if (i > 0) {
      // A hyphen after a number is part of it: a tax year (2025-26), a kind (75-ball).
      out += /^\d+$/.test(parts[i - 2]!) ? '-' : ' ';
    }
    if (part === '') continue;
    const { text, fixed } = word(part);
    out += first && !fixed ? text.charAt(0).toUpperCase() + text.slice(1) : text;
    first = false;
  }
  return out.trim();
}

/**
 * How a value reads in the web form's drop-down: the tool's own label for it, else the value itself where the tool
 * says its values are read as written (CSS keywords, codes), else defaultValueLabel.
 */
export function valueLabel(value: string, param: Pick<Param, 'valueLabels' | 'asWritten'>): string {
  const own = param.valueLabels && Object.hasOwn(param.valueLabels, value) ? param.valueLabels[value] : undefined;
  if (own !== undefined) return own;
  if (value === '') return '(leave out)';
  return param.asWritten ? value : defaultValueLabel(value);
}

/** A value's default label with a detail after it in brackets, taken from the data the tool uses: "Instagram portrait (1080 × 1350)". */
export const labelWith = (value: string, detail: string): string => `${defaultValueLabel(value)} (${detail})`;

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * What a value's label says beyond the value itself, for a list that shows the value: undefined when the label only
 * spells it differently ("Top left" for top-left, "PNG" for png); the bracket after a label that starts with the value
 * ("(1080 × 1350)" for "Instagram portrait (1080 × 1350)"); otherwise the whole label.
 */
export function labelDetail(value: string, label: string): string | undefined {
  const bare = plain(value);
  if (plain(label) === bare) return undefined;
  if (bare !== '') {
    for (let end = 1; end <= label.length; end++) {
      if (plain(label.slice(0, end)) !== bare) continue;
      // The whole value is read; what follows in brackets is detail ("Custom size" is a label of its own).
      const rest = label.slice(end).trim();
      if (rest === '') return undefined;
      if (/^\(.*\)$/.test(rest)) return rest;
      break;
    }
  }
  return label;
}

/** Letter-case and word styles, each written in its own style. */
export const CASE_STYLE_LABELS = {
  lower: 'lower case', upper: 'UPPER CASE', title: 'Title Case', camel: 'camelCase', pascal: 'PascalCase', snake: 'snake_case',
  kebab: 'kebab-case', constant: 'CONSTANT_CASE',
} as const;

/** Units of an angle, in words. */
export const ANGLE_LABELS = { rad: 'Radians', deg: 'Degrees' } as const;

/** A name from a tool's data, with a capital first letter, as a label starts. */
export const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
