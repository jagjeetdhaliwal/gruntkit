// Where an IP address is, from the DB-IP Lite tables (CC BY 4.0; see dbip.ts), looked up on this
// device. The country table is read whole; the city table in checked blocks. Addresses are never sent.
import { ToolError, type Engine } from '../../registry.ts';
import { need, type IpTables } from '../../platform.ts';
import { DBIP_ATTRIBUTION, DBIP_COUNTRY, DBIP_INDEX, DBIP_PLACES, DBIP_RANGES, DBIP_VERSION, blockFor, checkedBlock, countryOf, placeFromBlock, placeInBlock, readCityIndex, readCountryTable, type CityIndex, type CountryTable, type Place } from './dbip.ts';
import { compressV6, formatV4, parseV4, parseV6 } from './network.ts';

const MAX_ADDRESSES = 1000;

const countries = new WeakMap<IpTables, Promise<CountryTable>>();
const indexes = new WeakMap<IpTables, Promise<CityIndex>>();
const once = <T>(cache: WeakMap<IpTables, Promise<T>>, tables: IpTables, load: () => Promise<T>): Promise<T> => {
  let job = cache.get(tables);
  if (!job) {
    job = load();
    job.catch(() => cache.delete(tables));
    cache.set(tables, job);
  }
  return job;
};

let names: Intl.DisplayNames | undefined;
/** The English name of a country code; ZZ is DB-IP's code for reserved and unassigned space. */
export function countryName(code: string): string {
  if (code === 'ZZ') return 'no country (reserved, private or unassigned)';
  names ??= new Intl.DisplayNames(['en-GB'], { type: 'region' });
  try { return names.of(code) ?? code; } catch { return code; }
}

type Parsed = { text: string; v4?: number; v6?: bigint };

function parseAddress(raw: string): Parsed {
  const text = raw.trim().replace(/^\[(.*)\]$/, '$1').replace(/%.*$/, '');
  if (text.includes(':')) {
    const v6 = parseV6(text);
    // An IPv4-mapped address (::ffff:a.b.c.d) is looked up as the IPv4 address it carries.
    if (v6 >> 32n === 0xffffn) { const v4 = Number(v6 & 0xffffffffn); return { text: formatV4(v4), v4 }; }
    return { text: compressV6(v6), v6 };
  }
  if (!/^[\d.]+$/.test(text)) throw new ToolError(`"${text}" is not an IPv4 or IPv6 address`);
  const v4 = parseV4(text);
  return { text: formatV4(v4), v4 };
}

interface Found { ip: string; country: string; countryName: string; region?: string; city?: string; latitude?: number; longitude?: number }

async function cityLookup(tables: IpTables, address: Parsed, cache: Map<string, Promise<Uint8Array>>): Promise<Place | undefined> {
  const index = await once(indexes, tables, async () => readCityIndex(await tables.file(DBIP_INDEX.name)));
  const block = address.v4 !== undefined ? blockFor(index.v4, address.v4) : blockFor(index.v6, address.v6!);
  if (!block) return undefined;
  const get = (name: string, ref: { offset: number; length: number; sha256: string }) => {
    const key = `${name}@${ref.offset}`;
    let job = cache.get(key);
    if (!job) { job = tables.piece(name, ref.offset, ref.length).then((bytes) => checkedBlock(bytes, ref)); cache.set(key, job); }
    return job;
  };
  const place = placeInBlock(await get(DBIP_RANGES.name, block), block.start, address.v4 ?? address.v6!);
  if (place === undefined) return undefined;
  const ref = index.places[Math.floor(place / index.placesPerBlock)];
  if (!ref) throw new ToolError('The DB-IP city table is damaged (a place is missing)');
  return placeFromBlock(await get(DBIP_PLACES.name, ref), place % index.placesPerBlock);
}

export const ipGeolocation: Engine = {
  id: 'ip-geolocation',
  params: {
    input: { type: 'text', required: true, description: `IPv4 or IPv6 addresses, one per line (up to ${MAX_ADDRESSES}).` },
    detail: { type: 'enum', values: ['country', 'city'], default: 'country', description: 'country reads a 0.9 MB table once and sends nothing about the addresses. city also reads small checked blocks of the city table (about 10 KB each), so the server learns which of some 1,800 slices of the address space was asked for, but never the address.' },
  },
  async run({ input, detail }, platform) {
    const lines = String(input).split(/[\n,;]+/).map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) throw new ToolError('Give an IP address, such as 8.8.8.8 or 2001:4860:4860::8888');
    if (lines.length > MAX_ADDRESSES) throw new ToolError(`Give at most ${MAX_ADDRESSES} addresses at a time`);
    const addresses = lines.map(parseAddress);
    const tables = need(platform, 'ipTables');
    const found: Found[] = [];
    if (detail === 'city') {
      const blocks = new Map<string, Promise<Uint8Array>>();
      for (const address of addresses) {
        const place = await cityLookup(tables, address, blocks);
        const code = place?.country || 'ZZ';
        const entry: Found = { ip: address.text, country: code, countryName: countryName(code) };
        if (place && code !== 'ZZ') Object.assign(entry, { region: place.region, city: place.city, latitude: place.latitude, longitude: place.longitude });
        found.push(entry);
      }
    } else {
      const table = await once(countries, tables, async () => readCountryTable(await tables.file(DBIP_COUNTRY.name)));
      for (const address of addresses) {
        const code = countryOf(table, address) ?? 'ZZ';
        found.push({ ip: address.text, country: code, countryName: countryName(code) });
      }
    }
    const width = Math.max(...found.map((f) => f.ip.length));
    const describe = (f: Found) => {
      if (f.country === 'ZZ') return `${f.ip.padEnd(width)}  --  ${f.countryName}`;
      const where = [f.city, f.region].filter(Boolean).join(', ');
      return `${f.ip.padEnd(width)}  ${f.country}  ${f.countryName}${where ? `; ${where}` : ''}${f.latitude !== undefined ? ` (${f.latitude}, ${f.longitude})` : ''}`;
    };
    return {
      text: [...found.map(describe), '', `${DBIP_ATTRIBUTION} (release ${DBIP_VERSION}).${detail === 'city' ? ' City positions are approximate: often the centre of a town or region.' : ''}`].join('\n'),
      data: { results: found, source: `DB-IP Lite ${DBIP_VERSION}`, licence: 'CC BY 4.0' },
    };
  },
};
