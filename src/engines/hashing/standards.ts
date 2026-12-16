// What the page of a hash, checksum or encoding tool says the algorithm is: the size of what it gives, the standard
// that defines it, and its test vectors, which are the tool's own answers for the inputs that standard (or the body
// that keeps its test values) publishes results for. Each fact is held here once, by algorithm; the engines read it
// to plan their pages' tables (Engine.tables), and test/standards.test.ts holds every vector named as published to
// the value written down from that publication, and the sizes and alphabets to the tool's answers.
import type { Args, PageTable, TablePlan } from '../../registry.ts';

/** An input whose result a page shows. */
export interface Vector {
  /** As the tool takes it: text, or hex digits when `hex` is set. */
  input: string;
  hex?: boolean;
  /**
   * Where the result for this input is published: the test holds the tool's answer to that value. Absent when the page
   * shows the tool's answer only.
   */
  from?: string;
}

/** A hash or checksum, by the name the tool's `algorithm` option gives it. */
export interface DigestFacts {
  /** How many bits it gives (the usual size, where the tool lets the length be chosen). */
  bits: number;
  /** The document that defines it. */
  standard: string;
  vectors: Vector[];
  /** A sentence on what it must not be trusted with, where that matters most. */
  caution?: string;
  /** A checksum, which catches accidents only; otherwise a cryptographic hash. */
  checksum?: boolean;
}

const NIST_EXAMPLE = 'NIST example';
const NIST_CAVP = 'NIST CAVP';
const MD5_SUITE = 'RFC 1321';
const RIPEMD_PAPER = 'RIPEMD-160 paper';
/** The 448-bit and 896-bit messages of NIST's examples for FIPS 180-4. */
export const NIST_448 = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
export const NIST_896 = 'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu';

const sha2 = (bits: number, long: string): DigestFacts => ({
  bits, standard: 'FIPS 180-4',
  vectors: [{ input: '', from: NIST_CAVP }, { input: 'abc', from: NIST_EXAMPLE }, { input: long, from: NIST_EXAMPLE }],
});
const sha3 = (bits: number): DigestFacts => ({ bits, standard: 'FIPS 202', vectors: [{ input: '', from: NIST_EXAMPLE }, { input: 'abc' }] });
const CRC_CHECK = 'CRC catalogue';
// A CRC is defined by its parameters (width, polynomial, start, reflection, final XOR), as the catalogue lists them.
const crcModel = (bits: number): DigestFacts => ({ bits, standard: 'the CRC catalogue', vectors: [{ input: '123456789', from: CRC_CHECK }], checksum: true });

export const DIGESTS: Record<string, DigestFacts> = {
  MD5: {
    bits: 128, standard: 'RFC 1321',
    vectors: ['', 'a', 'abc', 'message digest', 'abcdefghijklmnopqrstuvwxyz'].map((input) => ({ input, from: MD5_SUITE })),
    caution: 'MD5 is broken for collision resistance: two inputs with the same MD5 can be made at will, so it shows accidental changes only.',
  },
  'SHA-1': {
    ...sha2(160, NIST_448),
    caution: 'SHA-1 is broken for collision resistance: two different files with the same SHA-1 were published in 2017.',
  },
  'SHA-256': sha2(256, NIST_448),
  'SHA-384': sha2(384, NIST_896),
  'SHA-512': sha2(512, NIST_896),
  'SHA3-224': sha3(224),
  'SHA3-256': sha3(256),
  'SHA3-384': sha3(384),
  'SHA3-512': sha3(512),
  'Keccak-256': { bits: 256, standard: 'the Keccak submission to SHA-3 (round 3)', vectors: [{ input: '', from: 'Keccak KAT' }, { input: 'abc' }] },
  'RIPEMD-160': { bits: 160, standard: 'ISO/IEC 10118-3', vectors: ['', 'a', 'abc', 'message digest'].map((input) => ({ input, from: RIPEMD_PAPER })) },
  BLAKE3: { bits: 256, standard: 'the BLAKE3 specification', vectors: [{ input: '', from: 'BLAKE3 test vectors' }, { input: 'abc' }] },
  BLAKE2b: { bits: 512, standard: 'RFC 7693', vectors: [{ input: '' }, { input: 'abc', from: 'RFC 7693' }] },
  BLAKE2s: { bits: 256, standard: 'RFC 7693', vectors: [{ input: '' }, { input: 'abc', from: 'RFC 7693' }] },
  'CRC-32': crcModel(32),
  'CRC-32C': crcModel(32),
  'CRC-32/BZIP2': crcModel(32),
  'CRC-32/MPEG-2': crcModel(32),
  'CRC-16/ARC': crcModel(16),
  'CRC-16/MODBUS': crcModel(16),
  'CRC-16/CCITT-FALSE': crcModel(16),
  'CRC-16/XMODEM': crcModel(16),
  'CRC-16/KERMIT': crcModel(16),
  'CRC-16/X-25': crcModel(16),
  'CRC-8': crcModel(8),
  'CRC-8/MAXIM': crcModel(8),
  'CRC-64/ECMA-182': crcModel(64),
  'CRC-64/XZ': crcModel(64),
  'Adler-32': { bits: 32, standard: 'RFC 1950', vectors: [{ input: '123456789' }], checksum: true },
};

/** The site's tool for storing passwords, which a page of a fast hash points to. */
const PASSWORDS = { text: 'For storing passwords use a slow hash made for them:', path: 'argon2-hash', name: 'Argon2 Hash and Verify' };
const CHECKSUM_CAUTION = 'A checksum catches accidental changes only: anyone can make data with a given checksum.';

/** How a page writes an input: in quotes, or as its bytes. */
export function inputLabel(vector: Vector): string {
  if (vector.hex) return `bytes ${vector.input.match(/../g)!.join(' ')}`;
  return vector.input === '' ? '"" (empty)' : `"${vector.input}"`;
}

const digits = (bits: number) => `${bits} bits, ${bits / 4} hex digits`;

/** Where each row's result comes from, said once under a table. */
function sourcesNote(published: number, rows: number): string {
  if (published === rows) return 'Each is this tool\'s answer; a test holds it to the value the named source publishes.';
  if (published === 0) return 'Each is this tool\'s answer; none of these inputs has a published result.';
  return 'Each is this tool\'s answer. Where a source is named, a test holds it to the value published there; the rest are the tool\'s answer only.';
}

/**
 * The tables of a hash or checksum tool's page. `fixed` is the algorithm the page fixes, if it fixes one: the page
 * then shows that algorithm's test vectors. A page that leaves the choice open shows every algorithm in `offered`
 * with its size, its standard and the tool's answer for one input. `args` are the other arguments of each run.
 */
export function digestTables(fixed: unknown, offered: readonly string[], args: Args = {}): TablePlan[] | undefined {
  if (typeof fixed === 'string' && DIGESTS[fixed]) {
    const facts = DIGESTS[fixed];
    const runs = facts.vectors.map((vector) => ({ ...args, input: vector.input, algorithm: fixed, ...(vector.hex ? { bytes: 'hex' } : {}) }));
    return [{
      runs, general: true,
      read: (_data, texts): PageTable => ({
        title: `${fixed} test vectors`,
        lead: `${fixed} gives ${facts.bits} bits, written as ${facts.bits / 4} hex digits. Defined in ${facts.standard}.`,
        head: ['Input', 'Published in', fixed],
        rows: facts.vectors.map((vector, at) => [inputLabel(vector), vector.from ?? '—', texts[at]!]),
        ...notes(facts.vectors.filter((vector) => vector.from).length, facts.vectors.length, [fixed]),
      }),
    }];
  }
  const shown = offered.filter((name) => DIGESTS[name]);
  if (shown.length < 2) return undefined;
  // One input for every row: the one the checksums' catalogue uses, or "abc", which every hash standard's examples start with.
  const checksums = shown.every((name) => DIGESTS[name]!.checksum);
  const input = checksums ? '123456789' : 'abc';
  const vectorOf = (name: string): Vector => DIGESTS[name]!.vectors.find((vector) => vector.input === input) ?? { input };
  return [{
    runs: shown.map((name) => ({ ...args, input, algorithm: name })), general: true,
    // A checksum's row gives the tool's note on it (data.usedBy: where it is used, another name); a hash's, the standard that defines it.
    read: (data, texts): PageTable => ({
      title: `The algorithms, with the ${checksums ? 'checksum' : 'hash'} of "${input}"`,
      head: ['Algorithm', 'Output', checksums ? 'Note' : 'Defined in', 'Published in', `"${input}"`],
      rows: shown.map((name, at) => [name, digits(DIGESTS[name]!.bits), checksums ? String((data[at] as { usedBy: string }).usedBy) : capitalFirst(DIGESTS[name]!.standard), vectorOf(name).from ?? '—', texts[at]!]),
      ...notes(shown.filter((name) => vectorOf(name).from).length, shown.length, shown),
    }),
  }];
}

const capitalFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The note under a table of digests: where its values come from, what the algorithms must not be trusted with, and the page for passwords. */
function notes(published: number, rows: number, names: string[]): Pick<PageTable, 'note' | 'see'> {
  const cautions = names.map((name) => DIGESTS[name]!.caution).filter((each): each is string => !!each);
  const checksums = names.every((name) => DIGESTS[name]!.checksum);
  const note = [sourcesNote(published, rows), ...cautions, ...(checksums ? [CHECKSUM_CAUTION] : [])].join(' ');
  return checksums ? { note } : { note, see: PASSWORDS };
}

/** A way of writing bytes as text. */
export interface EncodingFacts {
  name: string;
  standard: string;
  /** One sentence: how it writes bytes. */
  rule: string;
  /** A sentence after the standard: where the tool differs from how the standard writes it. */
  aside?: string;
  /** For the test: how many bytes make a whole group, and how many characters it writes for one. */
  group?: [bytes: number, characters: number];
  /** For the test: every character it writes, besides `pad`. */
  alphabet: string;
  pad?: string;
  /** The plain side, and the encoded side that the decoder's page decodes. */
  vectors: (Vector & { encoded: string })[];
}

const RFC4648 = 'RFC 4648';
const fooBar = (encoded: string[]) => ['f', 'fo', 'foo', 'foob', 'fooba', 'foobar'].map((input, at) => ({ input, encoded: encoded[at]!, from: RFC4648 }));
const range = (from: string, to: string) => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, at) => String.fromCharCode(from.charCodeAt(0) + at)).join('');
const ALNUM = range('A', 'Z') + range('a', 'z') + range('0', '9');

export const ENCODINGS: Record<string, EncodingFacts> = {
  base64: {
    name: 'Base64', standard: 'RFC 4648, section 4', group: [3, 4], alphabet: `${ALNUM}+/`, pad: '=',
    rule: 'Base64 writes every 3 bytes as 4 characters from A–Z, a–z, 0–9, + and /, and pads the last group with =.',
    vectors: fooBar(['Zg==', 'Zm8=', 'Zm9v', 'Zm9vYg==', 'Zm9vYmE=', 'Zm9vYmFy']),
  },
  base32: {
    name: 'Base32', standard: 'RFC 4648, section 6', group: [5, 8], alphabet: `${range('A', 'Z')}234567`, pad: '=',
    rule: 'Base32 writes every 5 bytes as 8 characters from A–Z and 2–7, and pads the last group with =.',
    vectors: fooBar(['MY======', 'MZXQ====', 'MZXW6===', 'MZXW6YQ=', 'MZXW6YTB', 'MZXW6YTBOI======']),
  },
  hex: {
    name: 'Hex', standard: 'RFC 4648, section 8 (Base16)', group: [1, 2], alphabet: '0123456789abcdef',
    rule: 'Hex writes every byte as 2 characters from 0–9 and a–f.',
    aside: 'RFC 4648 writes the letters as capitals; this tool writes small ones, and reads either.',
    vectors: fooBar(['66', '666F', '666F6F', '666F6F62', '666F6F6261', '666F6F626172']),
  },
  base58: {
    name: 'Base58', standard: 'draft-msporny-base58, which writes up Bitcoin\'s alphabet', alphabet: '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',
    rule: 'Base58 reads the bytes as one number and writes it with 58 characters, leaving out 0, O, I and l; each zero byte at the start becomes a 1.',
    vectors: [
      { input: 'Hello World!', encoded: '2NEpo7TZRRrLZSi2U', from: 'draft-msporny-base58' },
      { input: 'The quick brown fox jumps over the lazy dog.', encoded: 'USm3fpXnKG5EUBx2ndxBDMPVciP5hGey2Jh4NDv6gmeo1LkMeiKrLJUUBk6Z', from: 'draft-msporny-base58' },
      { input: '0000287fb4cd', hex: true, encoded: '11233QC4' },
    ],
  },
  ascii85: {
    name: 'Ascii85', standard: 'Adobe\'s PostScript Language Reference', group: [4, 5], alphabet: `${range('!', 'u')}z`,
    rule: 'Ascii85 writes every 4 bytes as 5 characters from ! to u, and four zero bytes as z.',
    vectors: [{ input: 'Man ', encoded: '9jqo^' }, { input: 'Hello', encoded: '87cURDZ' }],
  },
  z85: {
    name: 'Z85', standard: 'ZeroMQ RFC 32', group: [4, 5], alphabet: `${range('0', '9')}${range('a', 'z')}${range('A', 'Z')}.-:+=^!/*?&<>()[]{}@%$#`,
    rule: 'Z85 writes every 4 bytes as 5 characters from an alphabet with no quotes or backslash, so the text is safe in source code and JSON; it takes whole groups of 4 bytes only.',
    vectors: [{ input: '864fd26fb559f75b', hex: true, encoded: 'HelloWorld', from: 'ZeroMQ RFC 32' }],
  },
  base45: {
    name: 'Base45', standard: 'RFC 9285', group: [2, 3], alphabet: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:',
    rule: 'Base45 writes every 2 bytes as 3 characters from 0–9, A–Z, space and $ % * + - . / :, and a last odd byte as 2. QR codes hold these characters compactly.',
    vectors: [
      { input: 'AB', encoded: 'BB8', from: 'RFC 9285' },
      { input: 'Hello!!', encoded: '%69 VD92EX0', from: 'RFC 9285' },
      { input: 'base-45', encoded: 'UJCLQE7W581', from: 'RFC 9285' },
      { input: 'ietf!', encoded: 'QED8WEX0', from: 'RFC 9285' },
    ],
  },
  url: {
    name: 'Percent-encoding', standard: 'RFC 3986, section 2.1', alphabet: `${ALNUM}-_.!~*'()%0123456789ABCDEF`,
    rule: 'Every UTF-8 byte other than A–Z, a–z, 0–9 and - _ . ! ~ * \' ( ) is written as % and two hex digits, as JavaScript\'s encodeURIComponent writes it.',
    vectors: [
      { input: 'a b', encoded: 'a%20b' },
      { input: 'café', encoded: 'caf%C3%A9' },
      { input: 'q=1&x=a/b', encoded: 'q%3D1%26x%3Da%2Fb' },
      { input: '100% sure?', encoded: '100%25%20sure%3F' },
    ],
  },
  'quoted-printable': {
    name: 'Quoted-printable', standard: 'RFC 2045, section 6.7', alphabet: '',
    rule: 'Quoted-printable keeps printable ASCII, spaces and tabs as they are, but for = and a space or tab that ends a line; it writes those and every other byte as = and two hex digits, and breaks a line longer than 76 characters with a = at its end.',
    vectors: [
      { input: 'café', encoded: 'caf=C3=A9' },
      { input: '1 + 1 = 2', encoded: '1 + 1 =3D 2' },
      { input: 'naïve résumé', encoded: 'na=C3=AFve r=C3=A9sum=C3=A9' },
    ],
  },
};

/**
 * The table of an encoding tool's page: its rule and standard, and the tool's answers for the vectors, encoded or
 * decoded as the page's direction says. `args` are the other arguments of each run.
 */
export function encodingTable(key: string, direction: unknown, args: Args = {}): TablePlan {
  const facts = ENCODINGS[key]!;
  const decode = direction === 'decode';
  const vectors = facts.vectors;
  const runs = vectors.map((vector) => ({
    ...args, ...(decode ? { input: vector.encoded } : { input: vector.input }), ...(vector.hex ? { bytes: 'hex' } : {}),
  }));
  // With no published result among the inputs, the table has no column to say where each is published.
  const published = vectors.filter((vector) => vector.from).length;
  const source = (vector: Vector) => (published ? [vector.from ?? '—'] : []);
  return {
    runs, general: true,
    read: (_data, texts): PageTable => ({
      title: `${facts.name} ${published ? 'test vectors' : 'examples'}`,
      lead: [facts.rule, `Defined in ${facts.standard}.`, ...(facts.aside ? [facts.aside] : [])].join(' '),
      head: decode ? [facts.name, ...(published ? ['Published in'] : []), 'Decoded'] : ['Input', ...(published ? ['Published in'] : []), facts.name],
      rows: vectors.map((vector, at) => (decode
        ? [vector.encoded, ...source(vector), vector.hex ? `bytes ${texts[at]!.match(/../g)!.join(' ')}` : `"${texts[at]!}"`]
        : [inputLabel(vector), ...source(vector), texts[at]!])),
      note: published ? sourcesNote(published, vectors.length) : 'Each is this tool\'s answer, not a published test value.',
    }),
  };
}
