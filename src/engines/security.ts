import { ToolError, type Engine } from '../registry.ts';
/** The standards' data, which only a page's tables use: imported when the build asks for them, never in the browser. */
const standards = () => import('./hashing/standards.ts');

export const hash: Engine = {
  id: 'hash',
  params: {
    input: { type: 'text', description: 'Text to hash (as UTF-8 bytes).', required: true },
    algorithm: { type: 'enum', values: ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'], description: 'Hash algorithm.', default: 'SHA-256' },
  },
  /** The algorithm's size, standard and test vectors (see standards.ts). */
  tables: async (fixed) => (await standards()).digestTables(fixed.algorithm, ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']),
  async run({ input, algorithm }) {
    const digest = await crypto.subtle.digest(algorithm, new TextEncoder().encode(input));
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return { text: hex, data: { algorithm, hex } };
  },
};

/** Uniform random index below `limit`, without modulo bias. */
function randomIndex(limit: number): number {
  const ceiling = Math.floor(0x100000000 / limit) * limit;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer); while (buffer[0]! >= ceiling);
  return buffer[0]! % limit;
}

const PASSWORD_CLASSES = ['abcdefghijklmnopqrstuvwxyz', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789'];
const SYMBOLS = '!@#$%^&*-_=+?';

/**
 * Bits of entropy of a password drawn uniformly from those of `length` characters over the joined
 * classes that use every class: log2 of n^length times the share that has each class, counted by
 * inclusion-exclusion over the classes left out.
 */
function passwordBits(classes: string[], length: number): number {
  const n = classes.reduce((sum, c) => sum + c.length, 0);
  let share = 0;
  for (let mask = 0; mask < 1 << classes.length; mask++) {
    let missing = 0;
    let sign = 1;
    classes.forEach((c, i) => { if (mask & (1 << i)) { missing += c.length; sign = -sign; } });
    share += sign * ((n - missing) / n) ** length;
  }
  return length * Math.log2(n) + Math.log2(share);
}

/** "≈ 128.4 bits", the entropy as the result's note gives it. */
export const passwordEntropy = (length: number, symbols: boolean): number =>
  Math.round(passwordBits(symbols ? [...PASSWORD_CLASSES, SYMBOLS] : PASSWORD_CLASSES, length) * 10) / 10;
/** The lengths a page for a list of passwords gives the entropy of. */
export const PASSWORD_TABLE_LENGTHS = [12, 16, 20, 24, 32];

export const password: Engine = {
  id: 'password',
  params: {
    length: { type: 'number', description: 'Characters per password (4-256).', default: 20 },
    count: { type: 'number', description: 'How many to generate (1-100).', default: 1 },
    symbols: { type: 'boolean', description: `Include punctuation (${SYMBOLS}).`, default: true },
  },
  /**
   * A page for a list of passwords says what each one in the list is made of, and the entropy of one password at
   * other lengths. The passwords are made by chance and are not shown; the figures are passwordBits', which run()
   * gives in its note, for the options the page fixes and the defaults of the rest.
   */
  tables(fixed) {
    const count = Number(fixed.count);
    if (!Number.isInteger(count) || count < 2) return undefined;
    const length = typeof fixed.length === 'number' ? fixed.length : 20;
    const symbols = typeof fixed.symbols === 'boolean' ? fixed.symbols : true;
    const kinds = ['lowercase letters', 'capitals', 'digits', ...(symbols ? [`symbols (${SYMBOLS})`] : [])];
    const sizes = [26, 26, 10, ...(symbols ? [SYMBOLS.length] : [])];
    const pool = sizes.reduce((sum, each) => sum + each, 0);
    const parts = kinds.map((kind, at) => `${sizes[at]} ${kind}`);
    return [{
      runs: [],
      read: () => ({
        title: `What each of the ${count} passwords is made of`,
        head: ['Length', 'Drawn from', 'Always has', 'Entropy'],
        rows: [[
          `${length} characters`,
          `${pool} characters: ${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`,
          symbols ? 'a lowercase letter, a capital, a digit and a symbol' : 'a lowercase letter, a capital and a digit',
          `≈ ${passwordEntropy(length, symbols)} bits`,
        ]],
        note: 'Each password is drawn on its own from the device\'s secure random source, so one seen by someone else says nothing of the rest.',
      }),
    }, {
      runs: [],
      read: () => ({
        title: 'The entropy of one password, by length',
        head: ['Length', 'With symbols', 'Without symbols'],
        rows: PASSWORD_TABLE_LENGTHS.map((each) => [`${each} characters`, `≈ ${passwordEntropy(each, true)} bits`, `≈ ${passwordEntropy(each, false)} bits`]),
        note: 'The number of passwords of that length that have every kind of character, as a power of two: what this tool gives with its result.',
      }),
    }];
  },
  run({ length, count, symbols }) {
    if (!Number.isInteger(length) || length < 4 || length > 256) throw new ToolError('length must be a whole number from 4 to 256');
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new ToolError('count must be a whole number from 1 to 100');
    const classes = symbols ? [...PASSWORD_CLASSES, SYMBOLS] : PASSWORD_CLASSES;
    const alphabet = classes.join('');
    // Draw whole passwords and keep the first that has every class: still uniform over the passwords that qualify.
    const draw = (): string => {
      for (;;) {
        const candidate = Array.from({ length }, () => alphabet[randomIndex(alphabet.length)]).join('');
        if (classes.every((c) => [...candidate].some((ch) => c.includes(ch)))) return candidate;
      }
    };
    const passwords = Array.from({ length: count }, draw);
    const entropyBits = passwordEntropy(length, symbols);
    return {
      text: passwords.join('\n'),
      note: `≈ ${entropyBits} bits of entropy${count > 1 ? ' each' : ''}; every password has a lowercase letter, a capital, a digit${symbols ? ' and a symbol' : ''}.`,
      data: { passwords, entropyBits },
    };
  },
};

export const uuid: Engine = {
  id: 'uuid',
  params: { count: { type: 'number', description: 'How many UUIDs to generate (1-1000).', default: 1 } },
  run({ count }) {
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('count must be a whole number from 1 to 1000');
    const uuids = Array.from({ length: count }, () => crypto.randomUUID());
    return { text: uuids.join('\n'), data: { uuids } };
  },
};

function decodeSegment(segment: string, label: string): unknown {
  try {
    const binary = atob(segment.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(segment.length / 4) * 4, '='));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0))));
  } catch {
    throw new ToolError(`The token's ${label} is not Base64URL-encoded JSON`);
  }
}

// A date claim above this many seconds (year 5138) was almost certainly written in milliseconds.
const MILLISECONDS_FROM = 1e11;

export const jwt: Engine = {
  id: 'jwt',
  params: { input: { type: 'text', description: 'The JWT. The signature is NOT verified.', required: true } },
  run({ input }) {
    const parts = input.trim().replace(/^Bearer\s+/i, '').split('.');
    if (parts.length === 5) {
      // JWE compact form: header.encrypted-key.iv.ciphertext.tag; only the header is readable.
      const header = decodeSegment(parts[0]!, 'header');
      const data = { header, encrypted: true, payload: null };
      return { text: JSON.stringify(data, null, 2), data, note: 'This is an encrypted token (JWE, five parts): only the header can be read; the payload needs the key it was encrypted for.' };
    }
    if (parts.length !== 3) throw new ToolError(`A JWT has three dot-separated parts (an encrypted JWE has five); this has ${parts.length}`);
    const header = decodeSegment(parts[0]!, 'header');
    const payload = decodeSegment(parts[1]!, 'payload') as Record<string, unknown>;
    const data: Record<string, unknown> = { header, payload, signatureVerified: false };
    const warnings: string[] = [];
    for (const claim of ['iat', 'nbf', 'exp'] as const) {
      const seconds = payload?.[claim];
      if (typeof seconds !== 'number') continue;
      // A Date reaches 8.64e15 ms either side of 1970 (years -271821 to 275760); past that there is no date to show.
      const date = new Date(seconds * 1000);
      data[`${claim}Date`] = Number.isNaN(date.getTime())
        ? `out of range: ${seconds} seconds is beyond the dates that can be shown (8,640,000,000,000 seconds either side of 1970, about year 275760)`
        : date.toISOString();
      if (Math.abs(seconds) >= MILLISECONDS_FROM) {
        const asMs = new Date(seconds);
        warnings.push(`${claim} ${seconds} looks like milliseconds, but JWT dates are in seconds${Number.isNaN(asMs.getTime()) ? '' : `; read as milliseconds it would be ${asMs.toISOString()}`}`);
      }
    }
    if (typeof payload?.exp === 'number') data.expired = payload.exp * 1000 < Date.now();
    if (warnings.length) data.warnings = warnings;
    return { text: JSON.stringify(data, null, 2), data, ...(warnings.length ? { note: `${warnings.join('. ')}.` } : {}) };
  },
};
