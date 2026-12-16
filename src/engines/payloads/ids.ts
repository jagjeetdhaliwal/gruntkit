import { ToolError, type Engine } from '../../registry.ts';
import { byteSource, hex, iso, readInstant } from './bytes.ts';
import { MAX_DATE_MS } from '../iso-date.ts';

// Identifiers that carry a timestamp: UUIDs (RFC 9562), ULIDs, KSUIDs,
// Snowflake IDs and MongoDB ObjectIds. Decoding reads only what the format
// defines; nothing is looked up.

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 100-nanosecond intervals between 1582-10-15 (the Gregorian reform) and 1970-01-01. */
const GREGORIAN_OFFSET = 0x01b21dd213814000n;
const KSUID_EPOCH = 1_400_000_000;

const idLines = (input: string): string[] => input.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);

/**
 * Decode each non-blank line. A line that fails does not stop the others: the good ones are
 * decoded and the bad ones listed by line number. Only when every line fails is it an error.
 */
function eachLine<T>(input: string, decode: (item: string) => T): { results: T[]; errors: { line: number; input: string; error: string }[]; note?: string } {
  const results: T[] = [];
  const errors: { line: number; input: string; error: string }[] = [];
  let first: unknown;
  input.split(/\r\n|\r|\n/).forEach((raw, i) => {
    const item = raw.trim();
    if (!item) return;
    try { results.push(decode(item)); } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      first ??= error;
      errors.push({ line: i + 1, input: item, error: error.message });
    }
  });
  if (results.length === 0 && first) throw first;
  if (errors.length === 0) return { results, errors };
  const shown = errors.slice(0, 5).map((e) => `line ${e.line}: ${e.error.replace(/\.$/, '')}`).join('; ');
  const more = errors.length > 5 ? `; and ${errors.length - 5} more` : '';
  return { results, errors, note: `${errors.length} line${errors.length === 1 ? ' was' : 's were'} left out: ${shown}${more}.` };
}

/** One result as itself; several, or any left out, as a list with the lines that failed. */
const listData = <T>(results: T[], errors: unknown[]) => (results.length === 1 && errors.length === 0 ? results[0] : { ids: results, ...(errors.length ? { errors } : {}) });

const toBig = (bytes: Uint8Array): bigint => bytes.reduce((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

function fromBig(value: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) { out[i] = Number(value & 0xffn); value >>= 8n; }
  return out;
}

const formatUuid = (bytes: Uint8Array): string => {
  const h = hex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

/** ISO time with the 100 ns precision a v1 or v6 UUID carries. */
function isoTicks(ticks: bigint): { iso: string; unixMs: number } {
  const since1970 = ticks - GREGORIAN_OFFSET;
  const ms = Number(since1970 / 10000n);
  const rest = Number(((since1970 % 10000n) + 10000n) % 10000n);
  const base = iso(ms - (since1970 < 0n && rest ? 1 : 0));
  return { iso: `${base.slice(0, -1)}${String(rest).padStart(4, '0')}Z`, unixMs: ms };
}

const VERSION_NAMES: Record<number, string> = {
  1: 'Gregorian time and node (MAC address)', 2: 'DCE Security', 3: 'name-based, MD5', 4: 'random', 5: 'name-based, SHA-1',
  6: 'reordered Gregorian time', 7: 'Unix time-ordered', 8: 'custom (vendor-specific)',
};

function decodeUuid(text: string): Record<string, unknown> {
  const clean = text.replace(/^urn:uuid:/i, '').replace(/^\{|\}$/g, '');
  if (!/^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$/.test(clean)) {
    throw new ToolError(`"${text}" is not a UUID (32 hex digits, usually as 8-4-4-4-12), a ULID (26 characters) or a KSUID (27 characters)`);
  }
  const bytes = Uint8Array.from(clean.replace(/-/g, '').match(/../g)!, (pair) => parseInt(pair, 16));
  const out: Record<string, unknown> = { kind: 'uuid', canonical: formatUuid(bytes) };
  if (bytes.every((b) => b === 0)) return { ...out, special: 'nil UUID (all zeros)' };
  if (bytes.every((b) => b === 0xff)) return { ...out, special: 'max UUID (all ones)' };
  const variantBits = bytes[8]! >> 5;
  const variant = variantBits < 4 ? 'NCS (reserved, backward compatibility)' : variantBits < 6 ? 'RFC 9562 (OSF DCE)' : variantBits === 6 ? 'Microsoft (reserved, GUID)' : 'reserved for future definition';
  out.variant = variant;
  if (variantBits < 4 || variantBits >= 6) return out;
  const version = bytes[6]! >> 4;
  out.version = version;
  out.versionName = VERSION_NAMES[version] ?? 'unknown (not defined by RFC 9562)';
  const clockSeq = ((bytes[8]! & 0x3f) << 8) | bytes[9]!;
  const node = hex(bytes.subarray(10), ':');
  if (version === 1 || version === 6) {
    const ticks = version === 1
      ? (BigInt(((bytes[6]! & 0x0f) << 8) | bytes[7]!) << 48n) | (BigInt((bytes[4]! << 8) | bytes[5]!) << 32n) | toBig(bytes.subarray(0, 4))
      : (toBig(bytes.subarray(0, 4)) << 28n) | (BigInt((bytes[4]! << 8) | bytes[5]!) << 12n) | BigInt(((bytes[6]! & 0x0f) << 8) | bytes[7]!);
    const time = isoTicks(ticks);
    Object.assign(out, { time: time.iso, unixMs: time.unixMs, ticks: ticks.toString(), clockSequence: clockSeq, node,
      nodeKind: bytes[10]! & 1 ? 'random (multicast bit set)' : 'looks like a MAC address' });
  } else if (version === 2) {
    const domains = ['person (POSIX UID)', 'group (POSIX GID)', 'organisation'];
    Object.assign(out, { localDomain: domains[bytes[9]!] ?? `domain ${bytes[9]}`, localIdentifier: toBig(bytes.subarray(0, 4)).toString(), node });
  } else if (version === 7) {
    const ms = Number(toBig(bytes.subarray(0, 6)));
    Object.assign(out, { time: iso(ms), unixMs: ms });
  }
  return out;
}

function decodeUlid(text: string): Record<string, unknown> {
  const upper = text.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
  let value = 0n;
  for (const ch of upper) {
    const digit = CROCKFORD.indexOf(ch);
    if (digit < 0) throw new ToolError(`"${text}" is not a ULID: "${ch}" is not a Crockford Base32 character`);
    value = value * 32n + BigInt(digit);
  }
  if (value >> 128n) throw new ToolError(`"${text}" is not a ULID: it starts above 7ZZZZZZZZZ..., so it overflows 128 bits`);
  const bytes = fromBig(value, 16);
  const ms = Number(value >> 80n);
  return { kind: 'ulid', canonical: upper, time: iso(ms), unixMs: ms, randomness: hex(bytes.subarray(6)), asUuid: formatUuid(bytes) };
}

function decodeKsuid(text: string): Record<string, unknown> {
  let value = 0n;
  for (const ch of text) {
    const digit = BASE62.indexOf(ch);
    if (digit < 0) throw new ToolError(`"${text}" is not a KSUID: "${ch}" is not a Base62 character`);
    value = value * 62n + BigInt(digit);
  }
  if (value >> 160n) throw new ToolError(`"${text}" is not a KSUID: it overflows 160 bits`);
  const bytes = fromBig(value, 20);
  const seconds = Number(toBig(bytes.subarray(0, 4))) + KSUID_EPOCH;
  return { kind: 'ksuid', canonical: text, time: iso(seconds * 1000), unixSeconds: seconds, payload: hex(bytes.subarray(4)) };
}

function describe(fields: Record<string, unknown>): string {
  const labels: Record<string, string> = {
    kind: 'type', canonical: 'canonical', special: 'special', variant: 'variant', time: 'time (UTC)', unixMs: 'Unix ms', unixSeconds: 'Unix seconds',
    ticks: '100 ns ticks since 1582-10-15', clockSequence: 'clock sequence', node: 'node', nodeKind: 'node is', localDomain: 'local domain',
    localIdentifier: 'local identifier', randomness: 'randomness', payload: 'payload', asUuid: 'as a UUID',
  };
  const lines: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'version') lines.push(`version: ${value} (${fields.versionName})`);
    else if (key !== 'versionName' && labels[key]) lines.push(`${labels[key]}: ${key === 'kind' ? String(value).toUpperCase() : value}`);
  }
  return lines.join('\n');
}

export const uuidDecode: Engine = {
  id: 'uuid-decode',
  params: {
    input: { type: 'text', description: 'One or more UUIDs, ULIDs or KSUIDs, one per line. UUIDs may have braces, urn:uuid: or no hyphens.', required: true },
  },
  run({ input }) {
    if (idLines(input).length === 0) throw new ToolError('Enter at least one UUID, ULID or KSUID');
    const { results, errors, note } = eachLine(input, (id) => {
      const plain = id.replace(/^urn:uuid:/i, '').replace(/^\{|\}$/g, '').replace(/-/g, '');
      if (plain.length === 32) return decodeUuid(id);
      if (id.length === 26) return decodeUlid(id);
      if (id.length === 27) return decodeKsuid(id);
      return decodeUuid(id);
    });
    return { text: results.map(describe).join('\n\n'), data: listData(results, errors), ...(note ? { note } : {}) };
  },
};

// ------------------------------------------------------------------ generate

function encodeCrockford(value: bigint, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) { out = CROCKFORD[Number(value & 31n)]! + out; value >>= 5n; }
  return out;
}

function encodeBase62(value: bigint, length: number): string {
  let out = '';
  while (value > 0n) { out = BASE62[Number(value % 62n)]! + out; value /= 62n; }
  return out.padStart(length, '0');
}

export const sortableId: Engine = {
  id: 'sortable-id',
  params: {
    kind: { type: 'enum', values: ['ulid', 'ksuid', 'uuidv7'], description: 'ULID (26 characters, Crockford Base32, ms precision), KSUID (27 characters, Base62, second precision) or UUID version 7.', default: 'ulid' },
    count: { type: 'number', description: 'How many to make (1-1000).', default: 5 },
    time: { type: 'string', description: 'The time to embed: an ISO 8601 date-time or Unix milliseconds. Empty means now.', default: '' },
    monotonic: { type: 'boolean', description: 'ULID and UUIDv7: make IDs sharing a millisecond sort in order of creation by counting up from the first one\'s random part.', default: true },
    seed: { type: 'string', description: 'Any text: the same seed and time give the same IDs. Empty uses the secure random generator.', default: '' },
  },
  run({ kind, count, time, monotonic, seed }) {
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('count must be a whole number from 1 to 1000');
    const ms = readInstant(time, 'time');
    if (ms < 0 || ms >= 2 ** 48) throw new ToolError('time must fall between 1970 and the year 10889, the range of a 48-bit millisecond count');
    const random = byteSource(seed);
    const ids: string[] = [];
    if (kind === 'ksuid') {
      const seconds = Math.floor(ms / 1000) - KSUID_EPOCH;
      if (seconds < 0 || seconds > 0xffffffff) throw new ToolError('A KSUID time must fall between 2014-05-13T16:53:20Z and 2150-06-19');
      for (let i = 0; i < count; i++) ids.push(encodeBase62((BigInt(seconds) << 128n) | random(16).reduce((acc, b) => (acc << 8n) | BigInt(b), 0n), 27));
    } else {
      // 80 bits after the timestamp: all random for a ULID; for UUIDv7, 74 random bits around the version and variant.
      let previous: bigint | undefined;
      for (let i = 0; i < count; i++) {
        let tail = random(10).reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
        if (kind === 'uuidv7') tail &= (1n << 74n) - 1n;
        if (monotonic && previous !== undefined) {
          tail = previous + 1n;
          if (tail >> (kind === 'ulid' ? 80n : 74n)) throw new ToolError('The random part overflowed while counting up within one millisecond; make fewer IDs or turn off monotonic');
        }
        previous = tail;
        if (kind === 'ulid') ids.push(encodeCrockford((BigInt(ms) << 80n) | tail, 26));
        else {
          // 12 bits rand_a, then the variant bits 10, then 62 bits rand_b.
          const randA = tail >> 62n;
          const randB = tail & ((1n << 62n) - 1n);
          const value = (BigInt(ms) << 80n) | (7n << 76n) | (randA << 64n) | (2n << 62n) | randB;
          ids.push(formatUuid(fromBig(value, 16)));
        }
      }
    }
    return { text: ids.join('\n'), data: { kind, time: iso(kind === 'ksuid' ? Math.floor(ms / 1000) * 1000 : ms), ids } };
  },
};

// ------------------------------------------------------------------ Snowflake

interface Layout { epoch: number; label: string; fields: [name: string, bits: number][] }
const SNOWFLAKES: Record<string, Layout> = {
  twitter: { epoch: 1288834974657, label: 'X (Twitter)', fields: [['datacenter', 5], ['worker', 5], ['sequence', 12]] },
  discord: { epoch: 1420070400000, label: 'Discord', fields: [['worker', 5], ['process', 5], ['increment', 12]] },
  instagram: { epoch: 1314220021721, label: 'Instagram', fields: [['shard', 13], ['sequence', 10]] },
  mastodon: { epoch: 0, label: 'Mastodon', fields: [['sequence', 16]] },
};

export const snowflakeDecode: Engine = {
  id: 'snowflake-decode',
  params: {
    input: { type: 'text', description: 'One or more Snowflake IDs (decimal), one per line.', required: true },
    platform: { type: 'enum', values: ['discord', 'twitter', 'instagram', 'mastodon', 'custom'], description: 'Whose layout and epoch to use. custom uses the X layout (41-bit time, 10-bit machine, 12-bit sequence) with your epoch.', default: 'discord' },
    epoch: { type: 'number', description: 'With custom: the epoch in Unix milliseconds.', default: 0 },
  },
  run({ input, platform, epoch }) {
    if (platform === 'custom' && (!Number.isSafeInteger(epoch) || Math.abs(epoch) > MAX_DATE_MS)) throw new ToolError('epoch must be a whole number of Unix milliseconds within the range of dates (about ±275,000 years from 1970)');
    const layout: Layout = platform === 'custom' ? { epoch, label: 'custom', fields: [['machine', 10], ['sequence', 12]] } : SNOWFLAKES[platform]!;
    if (idLines(input).length === 0) throw new ToolError('Enter at least one Snowflake ID');
    const shift = BigInt(layout.fields.reduce((sum, [, bits]) => sum + bits, 0));
    const { results, errors, note } = eachLine(input, (id) => {
      if (!/^\d+$/.test(id)) throw new ToolError(`"${id}" is not a Snowflake ID; it should be a whole number in decimal`);
      const value = BigInt(id);
      if (value >> 64n) throw new ToolError(`"${id}" is larger than 64 bits`);
      const ms = Number(value >> shift) + layout.epoch;
      const result: Record<string, unknown> = { id, time: iso(ms), unixMs: ms };
      let rest = shift;
      for (const [name, bits] of layout.fields) {
        rest -= BigInt(bits);
        result[name] = Number((value >> rest) & ((1n << BigInt(bits)) - 1n));
      }
      return result;
    });
    const text = results.map((r) => Object.entries(r).map(([key, value]) => `${key === 'time' ? 'time (UTC)' : key === 'unixMs' ? 'Unix ms' : key}: ${value}`).join('\n')).join('\n\n');
    return { text: `layout: ${layout.label}, epoch ${iso(layout.epoch)}\n\n${text}`, data: listData(results, errors), ...(note ? { note } : {}) };
  },
};

// ------------------------------------------------------------------ ObjectId

export const objectIdDecode: Engine = {
  id: 'objectid-decode',
  params: {
    input: { type: 'text', description: 'One or more MongoDB ObjectIds (24 hex digits, ObjectId("...") is fine), or with direction from-date, a date-time.', required: true },
    direction: { type: 'enum', values: ['to-date', 'from-date'], description: 'to-date reads the time out of an ObjectId; from-date makes the smallest ObjectId for a time, for range queries on _id.', default: 'to-date', valueLabels: { 'to-date': 'ObjectId to date', 'from-date': 'Date to ObjectId' } },
  },
  run({ input, direction }) {
    if (idLines(input).length === 0) throw new ToolError('Enter at least one ObjectId');
    if (direction === 'from-date') {
      const { results, errors, note } = eachLine(input, (item) => {
        const ms = readInstant(item, 'the date');
        const seconds = Math.floor(ms / 1000);
        if (seconds < 0 || seconds > 0xffffffff) throw new ToolError('An ObjectId time must fall between 1970 and 2106-02-07');
        const id = seconds.toString(16).padStart(8, '0') + '0'.repeat(16);
        return { time: iso(seconds * 1000), objectId: id, query: `{ _id: { $gte: ObjectId("${id}") } }` };
      });
      return { text: results.map((r) => `${r.time} -> ${r.objectId}\n${r.query}`).join('\n\n'), data: listData(results, errors), ...(note ? { note } : {}) };
    }
    const { results, errors, note } = eachLine(input, (item) => {
      const match = /^(?:ObjectId\(\s*["']?)?([0-9a-fA-F]{24})(?:["']?\s*\))?$/.exec(item) ?? /^\{\s*"\$oid"\s*:\s*"([0-9a-fA-F]{24})"\s*\}$/.exec(item);
      if (!match) throw new ToolError(`"${item}" is not an ObjectId; expected 24 hex digits`);
      const h = match[1]!.toLowerCase();
      const seconds = parseInt(h.slice(0, 8), 16);
      return { objectId: h, time: iso(seconds * 1000), unixSeconds: seconds, random: h.slice(8, 18), counter: parseInt(h.slice(18), 16) };
    });
    const text = results.map((r) => `ObjectId: ${r.objectId}\ntime (UTC): ${r.time}\nUnix seconds: ${r.unixSeconds}\nrandom value: ${r.random}\ncounter: ${r.counter}`).join('\n\n');
    return { text, data: listData(results, errors), ...(note ? { note } : {}) };
  },
};
