// Downloads DB-IP's Lite country and city tables (CC BY 4.0, https://db-ip.com) for DBIP_VERSION,
// checks them against the SHA-256 pinned in src/engines/developer/dbip.ts, and builds the compact
// files ip-geolocation-offline reads (the formats are described there) into vendor-build/dbip/<version>/,
// which git ignores. vite dev and preview serve them from there; production serves them from R2 (see
// scripts/upload-vendor.ts). The build is deterministic: the outputs must match their pinned size and
// SHA-256, or nothing is written. --print builds and prints them without checking (for a new release).
//
//   node scripts/fetch-dbip.ts            into vendor-build/dbip/<version>/
//   node scripts/fetch-dbip.ts --cache    into the user cache folder (~/.cache/gruntkit/dbip/<version>/)
//   node scripts/fetch-dbip.ts --print    build and print sizes and hashes only
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { gzipSync } from 'fflate';
import { DBIP_COUNTRY, DBIP_INDEX, DBIP_PLACES, DBIP_RANGES, DBIP_SOURCES, DBIP_VERSION, PLACES_PER_BLOCK, RANGES_PER_BLOCK, putVarint, type DbipFile } from '../src/engines/developer/dbip.ts';
import { parseV4, parseV6 } from '../src/engines/developer/network.ts';
import { vendorCacheDir } from '../src/node/vendor-files.ts';

const print = process.argv.includes('--print');
const dir = process.argv.includes('--cache') ? vendorCacheDir('dbip', DBIP_VERSION) : fileURLToPath(new URL(`../vendor-build/dbip/${DBIP_VERSION}/`, import.meta.url));
const sourceDir = fileURLToPath(new URL(`../vendor-build/dbip-source/${DBIP_VERSION}/`, import.meta.url));
mkdirSync(sourceDir, { recursive: true });
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const gzip = (bytes: Uint8Array) => gzipSync(bytes, { level: 9, mtime: 0 });

async function source(kind: 'country' | 'city'): Promise<string> {
  const { url, size, sha256 } = DBIP_SOURCES[kind];
  const path = join(sourceDir, url.slice(url.lastIndexOf('/') + 1));
  if (!existsSync(path) || sha(readFileSync(path)) !== sha256) {
    console.log(`Downloading ${url}…`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length !== size || sha(bytes) !== sha256) throw new Error(`${url}: ${bytes.length} bytes, SHA-256 ${sha(bytes)}; expected ${size} bytes, ${sha256}`);
    writeFileSync(path, bytes);
  }
  return path;
}

/** The fields of one CSV line, with RFC 4180 quoting. */
function fields(line: string): string[] {
  const out: string[] = [];
  let at = 0;
  while (at <= line.length) {
    if (line[at] === '"') {
      let value = '';
      at++;
      for (;;) {
        const quote = line.indexOf('"', at);
        if (quote < 0) throw new Error(`unterminated quote: ${line}`);
        value += line.slice(at, quote);
        if (line[quote + 1] === '"') { value += '"'; at = quote + 2; continue; }
        at = quote + 2;
        break;
      }
      out.push(value);
    } else {
      const comma = line.indexOf(',', at);
      const end = comma < 0 ? line.length : comma;
      out.push(line.slice(at, end));
      at = end + 1;
    }
  }
  return out;
}

async function* rows(path: string): AsyncGenerator<string[]> {
  for await (const line of createInterface({ input: createReadStream(path).pipe(createGunzip()), crlfDelay: Infinity })) if (line) yield fields(line);
}

type Address = { v6: boolean; value: bigint };
const address = (text: string): Address => (text.includes(':') ? { v6: true, value: parseV6(text) } : { v6: false, value: BigInt(parseV4(text)) });

/** Checks that ranges follow on from each other with no gap or overlap. */
function follows(last: Map<boolean, bigint>, start: Address, end: Address): void {
  const previous = last.get(start.v6);
  if (previous !== undefined && start.value !== previous + 1n) throw new Error(`ranges do not follow on at ${start.value}`);
  last.set(start.v6, end.value);
}

async function country(): Promise<Uint8Array> {
  const codes: string[] = [];
  const v4: [bigint, number][] = [];
  const v6: [bigint, number][] = [];
  const last = new Map<boolean, bigint>();
  for await (const [from, to, cc] of rows(await source('country'))) {
    const start = address(from!);
    follows(last, start, address(to!));
    if (!/^[A-Z]{2}$/.test(cc!)) throw new Error(`bad country code ${cc}`);
    let code = codes.indexOf(cc!);
    if (code < 0) { code = codes.length; codes.push(cc!); }
    const list = start.v6 ? v6 : v4;
    if (list.at(-1)?.[1] !== code) list.push([start.value, code]);
  }
  const out: number[] = [...'GKC1'].map((c) => c.charCodeAt(0));
  const u16 = (n: number) => out.push(n >> 8, n & 0xff);
  const u32 = (n: number) => { u16(Math.floor(n / 65536)); u16(n % 65536); };
  u16(codes.length);
  for (const code of codes) out.push(code.charCodeAt(0), code.charCodeAt(1));
  u32(v4.length);
  u32(v6.length);
  for (const list of [v4, v6]) {
    let previous = 0n;
    for (const [start, code] of list) { putVarint(out, start - previous); previous = start; out.push(code); }
  }
  console.log(`country: ${v4.length} IPv4 and ${v6.length} IPv6 ranges, ${codes.length} codes`);
  return gzip(Uint8Array.from(out));
}

async function city(): Promise<{ index: Uint8Array; ranges: Uint8Array; places: Uint8Array }> {
  const placeIds = new Map<string, number>();
  const v4: [bigint, number][] = [];
  const v6: [bigint, number][] = [];
  const last = new Map<boolean, bigint>();
  for await (const [from, to, , cc, region, town, latitude, longitude] of rows(await source('city'))) {
    const start = address(from!);
    follows(last, start, address(to!));
    const key = [cc, region, town, latitude, longitude].map((f) => f!.replace(/[\t\n]/g, ' ')).join('\t');
    let id = placeIds.get(key);
    if (id === undefined) { id = placeIds.size; placeIds.set(key, id); }
    const list = start.v6 ? v6 : v4;
    if (list.at(-1)?.[1] !== id) list.push([start.value, id]);
  }
  const ranges: Uint8Array[] = [];
  const places: Uint8Array[] = [];
  let offset = 0;
  const head: number[] = [];
  const entries: { start: bigint; offset: number; length: number; sha256: string }[][] = [[], []];
  [v4, v6].forEach((list, family) => {
    for (let b = 0; b < list.length; b += RANGES_PER_BLOCK) {
      const slice = list.slice(b, b + RANGES_PER_BLOCK);
      const body: number[] = [];
      let previous = slice[0]![0];
      for (const [start, id] of slice) { putVarint(body, start - previous); previous = start; putVarint(body, id); }
      const packed = gzip(Uint8Array.from(body));
      entries[family]!.push({ start: slice[0]![0], offset, length: packed.length, sha256: sha(packed) });
      ranges.push(packed);
      offset += packed.length;
    }
  });
  const keys = [...placeIds.keys()];
  const placeEntries: { offset: number; length: number; sha256: string }[] = [];
  offset = 0;
  for (let b = 0; b < keys.length; b += PLACES_PER_BLOCK) {
    const packed = gzip(new TextEncoder().encode(keys.slice(b, b + PLACES_PER_BLOCK).join('\n')));
    placeEntries.push({ offset, length: packed.length, sha256: sha(packed) });
    places.push(packed);
    offset += packed.length;
  }
  head.push(...[...'GKI1'].map((c) => c.charCodeAt(0)));
  const u32 = (n: number) => head.push((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
  const ref = (e: { offset: number; length: number; sha256: string }) => { u32(e.offset); u32(e.length); head.push(...Buffer.from(e.sha256, 'hex')); };
  [entries[0]!.length, entries[1]!.length, placeEntries.length, PLACES_PER_BLOCK, RANGES_PER_BLOCK].forEach(u32);
  for (const family of entries) {
    for (const e of family) {
      for (let i = 15; i >= 0; i--) head.push(Number((e.start >> BigInt(i * 8)) & 0xffn));
      ref(e);
    }
  }
  placeEntries.forEach(ref);
  console.log(`city: ${v4.length} IPv4 and ${v6.length} IPv6 ranges in ${entries[0]!.length} + ${entries[1]!.length} blocks, ${keys.length} places in ${placeEntries.length} blocks`);
  const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  return { index: Uint8Array.from(head), ranges: join(ranges), places: join(places) };
}

const built: [DbipFile, Uint8Array][] = [[DBIP_COUNTRY, await country()]];
const c = await city();
built.push([DBIP_INDEX, c.index], [DBIP_RANGES, c.ranges], [DBIP_PLACES, c.places]);
for (const [file, bytes] of built) console.log(`  ${file.name}: { size: ${bytes.length}, sha256: '${sha(bytes)}' }`);
if (!print) {
  const wrong = built.filter(([file, bytes]) => bytes.length !== file.size || sha(bytes) !== file.sha256);
  if (wrong.length) throw new Error(`${wrong.map(([file]) => file.name).join(', ')} did not come out as pinned in src/engines/developer/dbip.ts; nothing was written`);
  mkdirSync(dir, { recursive: true });
  for (const [file, bytes] of built) writeFileSync(join(dir, file.name), bytes);
  writeFileSync(join(dir, 'LICENSE.txt'), `DB-IP Lite ${DBIP_VERSION}, https://db-ip.com/db/lite.php\nCreative Commons Attribution 4.0 International: https://creativecommons.org/licenses/by/4.0/\nThe data has been converted to a compact form; the values are DB-IP's.\n`);
  console.log(`DB-IP Lite ${DBIP_VERSION} in ${dir}`);
}
