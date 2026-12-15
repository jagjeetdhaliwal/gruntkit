// The DB-IP Lite IP-to-location tables (CC BY 4.0, https://db-ip.com), in compact forms built by
// scripts/fetch-dbip.ts from DB-IP's monthly CSV files, and the readers for them. Kept apart from
// the engine so the scripts, web/worker.js tests and both platforms can read the list.
//
// country.bin.gz, about 0.9 MB, is read whole: the address someone types is looked up on their own
// device and nothing about it is sent. It holds DB-IP's country table with neighbouring ranges of the
// same country joined:
//   "GKC1", u16 code count, the codes (2 ASCII bytes each), u32 IPv4 count, u32 IPv6 count, then for
//   each range its start as a varint delta from the previous start and a u8 code index.
//
// The city table (7.5 million ranges, 565,000 places) is too large to read whole in a browser, so it
// is read in blocks with HTTP range requests: city-index.bin (read whole) lists every block of
// city-ranges.bin (4,096 ranges each) by its first address, and every block of city-places.bin
// (512 places each), each with its offset, length and SHA-256, so every block is checked before use.
// A block request tells the server only which of about 1,800 slices of the address table is wanted.
//   index: "GKI1", u32 IPv4 blocks, u32 IPv6 blocks, u32 place blocks, u32 places per block, u32 ranges
//          per block; per range block 16 bytes of start address (big-endian; IPv4 in the last 4), u32
//          offset, u32 length, 32 bytes SHA-256; per place block u32 offset, u32 length, SHA-256.
//   range block (gzipped): per range a varint delta from the previous start (0 for the first) and a
//          varint place number.
//   place block (gzipped UTF-8): one line per place, "CC<TAB>region<TAB>city<TAB>latitude<TAB>longitude".
import { gunzipSync } from 'fflate';
import { ToolError } from '../../registry.ts';
import { DBIP_VERSION } from './dbip-version.ts';

export { DBIP_VERSION } from './dbip-version.ts';

export const DBIP_SOURCES = {
  country: { url: `https://download.db-ip.com/free/dbip-country-lite-${DBIP_VERSION}.csv.gz`, size: 4507360, sha256: '903c1c7f052b5a42683c5b81190b4017a1f6356de6950fe7ef6218960684792d' },
  city: { url: `https://download.db-ip.com/free/dbip-city-lite-${DBIP_VERSION}.csv.gz`, size: 84542583, sha256: '2abbd3e236894e0ac2e4c618da9a9eb107409a9a672dc6cdb23537bb08882584' },
};
export const DBIP_ATTRIBUTION = 'IP geolocation by DB-IP (db-ip.com), DB-IP Lite, licensed under CC BY 4.0';

export interface DbipFile { name: string; size: number; sha256: string }
// Pinned outputs of scripts/fetch-dbip.ts for DBIP_VERSION (it refuses to write different ones).
export const DBIP_COUNTRY: DbipFile = { name: 'country.bin.gz', size: 900830, sha256: '8d90296070be66fb2c408118e17c374b47c14f8a79d7df82cf73234e589f8e1c' };
export const DBIP_INDEX: DbipFile = { name: 'city-index.bin', size: 147152, sha256: '3f5bb4eaffe5a527220f4b8adbc0c2db90a673b8459e0fc9eb92e51a4c02ced8' };
export const DBIP_RANGES: DbipFile = { name: 'city-ranges.bin', size: 13563311, sha256: '40509a9c71ada71c3bcf0b5e1f129ced914b95a42e293fb560d12c2c8535d0d5' };
export const DBIP_PLACES: DbipFile = { name: 'city-places.bin', size: 10049601, sha256: '6d7eb77dece590d2bf47293dfa6577e971b3ba4088d6eeafd9447d31518766e4' };
export const DBIP_FILES = [DBIP_COUNTRY, DBIP_INDEX, DBIP_RANGES, DBIP_PLACES];

export const RANGES_PER_BLOCK = 4096;
export const PLACES_PER_BLOCK = 512;

// ------------------------------------------------------------------ varints

export function putVarint(out: number[], value: number | bigint): void {
  let v = BigInt(value);
  while (v >= 0x80n) { out.push(Number(v & 0x7fn) | 0x80); v >>= 7n; }
  out.push(Number(v));
}

class Reader {
  at = 0;
  private readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  get done(): boolean { return this.at >= this.bytes.length; }
  u8(): number {
    if (this.at >= this.bytes.length) throw new ToolError('The DB-IP table is damaged (it ends early)');
    return this.bytes[this.at++]!;
  }
  u16(): number { return (this.u8() << 8) | this.u8(); }
  u32(): number { return this.u16() * 65536 + this.u16(); }
  /** A varint that fits in a double (IPv4 deltas, place numbers). */
  small(): number {
    let value = 0, scale = 1, byte: number;
    do { byte = this.u8(); value += (byte & 0x7f) * scale; scale *= 128; } while (byte & 0x80);
    return value;
  }
  big(): bigint {
    let value = 0n, shift = 0n, byte: number;
    do { byte = this.u8(); value |= BigInt(byte & 0x7f) << shift; shift += 7n; } while (byte & 0x80);
    return value;
  }
  take(n: number): Uint8Array { const out = this.bytes.subarray(this.at, this.at + n); this.at += n; return out; }
}

const bigOf = (bytes: Uint8Array) => bytes.reduce((v, b) => (v << 8n) | BigInt(b), 0n);
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)));
}

/** The index of the last start that is <= value, in a sorted list read through `at`; -1 when none is. */
function lastAtOrBelow<T>(count: number, at: (i: number) => T, value: T): number {
  let low = 0, high = count - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (at(mid) <= value) { found = mid; low = mid + 1; } else high = mid - 1;
  }
  return found;
}

// ------------------------------------------------------------------ country table

export interface CountryTable { codes: string[]; v4: { starts: Float64Array; codes: Uint8Array }; v6: { starts: bigint[]; codes: Uint8Array } }

export function readCountryTable(gzipped: Uint8Array): CountryTable {
  const r = new Reader(gunzipSync(gzipped));
  if (String.fromCharCode(...r.take(4)) !== 'GKC1') throw new ToolError('The DB-IP country table is damaged');
  const codes = Array.from({ length: r.u16() }, () => String.fromCharCode(r.u8(), r.u8()));
  const [n4, n6] = [r.u32(), r.u32()];
  const v4 = { starts: new Float64Array(n4), codes: new Uint8Array(n4) };
  for (let i = 0, start = 0; i < n4; i++) { start += r.small(); v4.starts[i] = start; v4.codes[i] = r.u8(); }
  const v6 = { starts: new Array<bigint>(n6), codes: new Uint8Array(n6) };
  for (let i = 0, start = 0n; i < n6; i++) { start += r.big(); v6.starts[i] = start; v6.codes[i] = r.u8(); }
  return { codes, v4, v6 };
}

export function countryOf(table: CountryTable, address: { v4?: number; v6?: bigint }): string | undefined {
  if (address.v4 !== undefined) {
    const i = lastAtOrBelow(table.v4.starts.length, (k) => table.v4.starts[k]!, address.v4);
    return i < 0 ? undefined : table.codes[table.v4.codes[i]!];
  }
  const i = lastAtOrBelow(table.v6.starts.length, (k) => table.v6.starts[k]!, address.v6!);
  return i < 0 ? undefined : table.codes[table.v6.codes[i]!];
}

// ------------------------------------------------------------------ city table

export interface BlockRef { offset: number; length: number; sha256: string }
export interface CityIndex { v4: (BlockRef & { start: number })[]; v6: (BlockRef & { start: bigint })[]; places: BlockRef[]; placesPerBlock: number }

export function readCityIndex(bytes: Uint8Array): CityIndex {
  const r = new Reader(bytes);
  if (String.fromCharCode(...r.take(4)) !== 'GKI1') throw new ToolError('The DB-IP city index is damaged');
  const [b4, b6, bp, placesPerBlock] = [r.u32(), r.u32(), r.u32(), r.u32()];
  r.u32(); // ranges per block
  const ref = () => ({ offset: r.u32(), length: r.u32(), sha256: hex(r.take(32)) });
  const v4 = Array.from({ length: b4 }, () => { const start = Number(bigOf(r.take(16))); return { start, ...ref() }; });
  const v6 = Array.from({ length: b6 }, () => { const start = bigOf(r.take(16)); return { start, ...ref() }; });
  const places = Array.from({ length: bp }, ref);
  return { v4, v6, places, placesPerBlock };
}

/** The block (of the list given) whose ranges cover the address, or undefined. */
export function blockFor<T extends number | bigint>(blocks: (BlockRef & { start: T })[], value: T): (BlockRef & { start: T }) | undefined {
  const i = lastAtOrBelow(blocks.length, (k) => blocks[k]!.start, value);
  return i < 0 ? undefined : blocks[i];
}

/** The place number of the range that covers `value`, from one unpacked range block. */
export function placeInBlock(block: Uint8Array, start: number | bigint, value: number | bigint): number | undefined {
  const r = new Reader(block);
  let place: number | undefined;
  if (typeof start === 'number') {
    let at = start;
    while (!r.done) {
      at += r.small();
      const id = r.small();
      if (at > (value as number)) break;
      place = id;
    }
  } else {
    let at = start;
    while (!r.done) {
      at += r.big();
      const id = r.small();
      if (at > (value as bigint)) break;
      place = id;
    }
  }
  return place;
}

export interface Place { country: string; region: string; city: string; latitude: number; longitude: number }

export function placeFromBlock(block: Uint8Array, line: number): Place | undefined {
  const text = new TextDecoder().decode(block).split('\n')[line];
  if (text === undefined) return undefined;
  const [country, region, city, latitude, longitude] = text.split('\t');
  return { country: country!, region: region!, city: city!, latitude: Number(latitude), longitude: Number(longitude) };
}

/** Unpacks a block after checking it against the SHA-256 the index gives for it. */
export async function checkedBlock(bytes: Uint8Array, ref: BlockRef): Promise<Uint8Array> {
  if (bytes.length !== ref.length || (await sha256Hex(bytes)) !== ref.sha256) throw new ToolError('A block of the DB-IP city table did not match its checksum, so it was not used');
  return gunzipSync(bytes);
}
