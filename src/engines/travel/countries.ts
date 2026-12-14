// Country facts for travellers: plug types and mains voltage, tipping customs, and a
// random country for quizzes. Country names, capitals and continents come from
// GeoNames (CC BY 4.0). Plug and voltage facts follow the IEC's public "World Plugs"
// listing; the tipping notes are general guidance written for this tool. Both are
// kept short on purpose and say so.
import { ToolError, type Engine } from '../../registry.ts';
import { need, num } from '../calc/util.ts';
import { randomSource } from '../design/util.ts';
import { allCountries, type Country } from './trips.ts';

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const EXTRA_NAMES: Record<string, string> = {
  uk: 'GB', britain: 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'northern ireland': 'GB', usa: 'US', us: 'US', america: 'US', 'united states of america': 'US',
  holland: 'NL', netherlands: 'NL', 'south korea': 'KR', korea: 'KR', 'czech republic': 'CZ', 'ivory coast': 'CI', "cote d ivoire": 'CI', uae: 'AE', emirates: 'AE', turkiye: 'TR', burma: 'MM', 'east timor': 'TL', swaziland: 'SZ',
};

export function findCountry(query: string): Country {
  const q = fold(String(query));
  need(q !== '', 'Give a country name or code, such as Japan or JP');
  const list = allCountries();
  const iso = EXTRA_NAMES[q];
  const hit = list.find((c) => c.iso2 === iso)
    ?? list.find((c) => fold(c.iso2) === q || fold(c.iso3) === q || fold(c.name) === q)
    ?? list.find((c) => fold(c.name).startsWith(q) && q.length >= 4);
  if (!hit) throw new ToolError(`"${query}" is not a country this tool knows; try its English name or its two-letter code`);
  return hit;
}

// ---------------------------------------------------------------- plugs and voltage

/** ISO code: plug types, volts, hertz. */
const PLUGS: Record<string, [string, string, string]> = {
  US: ['A,B', '120', '60'], CA: ['A,B', '120', '60'], MX: ['A,B', '127', '60'], PR: ['A,B', '120', '60'], BS: ['A,B', '120', '60'], JM: ['A,B', '110', '50'], BB: ['A,B', '115', '50'],
  TT: ['A,B', '115', '60'], CU: ['A,B,C,L', '110/220', '60'], DO: ['A,B', '120', '60'], GT: ['A,B', '120', '60'], HN: ['A,B', '120', '60'], SV: ['A,B', '115', '60'], NI: ['A,B', '120', '60'],
  CR: ['A,B', '120', '60'], PA: ['A,B', '120', '60'], CO: ['A,B', '110', '60'], VE: ['A,B', '120', '60'], EC: ['A,B', '120', '60'], PE: ['A,B,C', '220', '60'], BO: ['A,C', '230', '50'],
  BR: ['C,N', '127/220', '60'], AR: ['C,I', '220', '50'], CL: ['C,L', '220', '50'], UY: ['C,F,I,L', '220', '50'], PY: ['C', '220', '50'],
  GB: ['G', '230', '50'], IE: ['G', '230', '50'], MT: ['G', '230', '50'], CY: ['G', '230', '50'],
  FR: ['C,E', '230', '50'], BE: ['C,E', '230', '50'], PL: ['C,E', '230', '50'], CZ: ['C,E', '230', '50'], SK: ['C,E', '230', '50'],
  DE: ['C,F', '230', '50'], NL: ['C,F', '230', '50'], LU: ['C,F', '230', '50'], AT: ['C,F', '230', '50'], ES: ['C,F', '230', '50'], PT: ['C,F', '230', '50'], SE: ['C,F', '230', '50'],
  NO: ['C,F', '230', '50'], FI: ['C,F', '230', '50'], IS: ['C,F', '230', '50'], HU: ['C,F', '230', '50'], RO: ['C,F', '230', '50'], BG: ['C,F', '230', '50'], GR: ['C,F', '230', '50'],
  HR: ['C,F', '230', '50'], SI: ['C,F', '230', '50'], RS: ['C,F', '230', '50'], BA: ['C,F', '230', '50'], ME: ['C,F', '230', '50'], MK: ['C,F', '230', '50'], AL: ['C,F', '230', '50'],
  XK: ['C,F', '230', '50'], EE: ['C,F', '230', '50'], LV: ['C,F', '230', '50'], LT: ['C,F', '230', '50'], UA: ['C,F', '230', '50'], BY: ['C,F', '230', '50'], MD: ['C,F', '230', '50'],
  RU: ['C,F', '230', '50'], TR: ['C,F', '230', '50'], GE: ['C,F', '220', '50'], AM: ['C,F', '230', '50'], AZ: ['C,F', '220', '50'], KZ: ['C,F', '220', '50'], UZ: ['C,F', '220', '50'],
  IT: ['C,F,L', '230', '50'], CH: ['C,J', '230', '50'], DK: ['C,E,F,K', '230', '50'],
  AU: ['I', '230', '50'], NZ: ['I', '230', '50'], FJ: ['I', '240', '50'], PG: ['I', '240', '50'], CN: ['A,C,I', '220', '50'],
  JP: ['A,B', '100', '50/60'], TW: ['A,B', '110', '60'], KR: ['C,F', '220', '60'], HK: ['G', '220', '50'], MO: ['D,G,M', '220', '50'], MN: ['C,E', '230', '50'],
  IN: ['C,D,M', '230', '50'], PK: ['C,D', '230', '50'], BD: ['C,D,G,K', '220', '50'], LK: ['D,G,M', '230', '50'], NP: ['C,D,M', '230', '50'], MV: ['C,D,G,J,K,L', '230', '50'],
  TH: ['A,B,C,O', '230', '50'], VN: ['A,C,F', '220', '50'], KH: ['A,C,G', '230', '50'], LA: ['A,B,C,E,F', '230', '50'], MM: ['C,D,F,G', '230', '50'], MY: ['G', '240', '50'],
  SG: ['G', '230', '50'], ID: ['C,F', '230', '50'], PH: ['A,B,C', '220', '60'], BN: ['G', '240', '50'],
  AE: ['C,D,G', '230', '50'], SA: ['G', '230', '60'], QA: ['D,G', '240', '50'], KW: ['C,G', '240', '50'], BH: ['G', '230', '50'], OM: ['C,G', '240', '50'], JO: ['B,C,D,F,G,J', '230', '50'],
  LB: ['A,B,C,D,G', '220', '50'], IL: ['C,H,M', '230', '50'], IR: ['C,F', '230', '50'], IQ: ['C,D,G', '230', '50'],
  EG: ['C,F', '220', '50'], MA: ['C,E', '220', '50'], TN: ['C,E', '230', '50'], DZ: ['C,F', '230', '50'], ZA: ['C,D,M,N', '230', '50'], NG: ['D,G', '230', '50'], KE: ['G', '240', '50'],
  GH: ['D,G', '230', '50'], TZ: ['D,G', '230', '50'], UG: ['G', '240', '50'], ET: ['C,E,F,L', '220', '50'], RW: ['C,J', '230', '50'], SN: ['C,D,E,K', '230', '50'], CI: ['C,E', '220', '50'],
  ZW: ['D,G', '220', '50'], ZM: ['C,D,G', '230', '50'], NA: ['D,M', '220', '50'], BW: ['D,G', '230', '50'], MU: ['C,G', '230', '50'], MG: ['C,D,E,J,K', '220', '50'],
};

/** Which socket types a plug of each type goes into without an adapter. */
const FITS: Record<string, string[]> = {
  A: ['A', 'B'], C: ['C', 'E', 'F', 'J', 'K', 'L', 'N'], E: ['E', 'F'], F: ['E', 'F'],
};
const fits = (plug: string, socket: string) => (FITS[plug] ?? [plug]).includes(socket);
const PLUG_NAMES: Record<string, string> = {
  A: 'two flat pins (US)', B: 'two flat pins and a round earth (US)', C: 'two round pins (Europlug)', D: 'three large round pins in a triangle (old British)',
  E: 'two round pins and an earth pin in the socket (French)', F: 'two round pins with side earth clips (Schuko)', G: 'three rectangular pins (British)',
  H: 'three pins in a V (Israeli)', I: 'two angled flat pins, with or without an earth (Australian)', J: 'three round pins (Swiss)', K: 'two round pins and a half-round earth (Danish)',
  L: 'three round pins in a row (Italian)', M: 'three large round pins (South African)', N: 'three round pins (Brazilian)', O: 'three round pins (Thai)',
};
const band = (volts: string) => volts.split('/').map((v) => (Number(v) < 150 ? 'low' : 'high'));

function plugInfo(c: Country): [string[], string, string] {
  const row = PLUGS[c.iso2];
  if (!row) throw new ToolError(`No plug data for ${c.name} in this tool's table of ${Object.keys(PLUGS).length} countries`);
  return [row[0].split(','), row[1], row[2]];
}

export const plugVoltage: Engine = {
  id: 'travel-plugs',
  params: {
    country: { type: 'string', required: true, description: 'Where you are going: a country name or code, such as Japan or JP.' },
    from: { type: 'string', default: '', description: 'Optional: where your devices come from, to say whether you need an adapter or a converter.' },
  },
  run({ country, from }) {
    const dest = findCountry(country);
    const [types, volts, hz] = plugInfo(dest);
    const lines = [
      `${dest.name}: plug types ${types.join(', ')}; ${volts} V, ${hz} Hz`,
      ...types.map((t) => `type ${t}: ${PLUG_NAMES[t]}`),
    ];
    const data: Record<string, unknown> = { country: dest.name, plugTypes: types, voltage: `${volts} V`, frequency: `${hz} Hz` };
    if (String(from).trim() !== '') {
      const home = findCountry(from);
      const [homeTypes, homeVolts, homeHz] = plugInfo(home);
      const verdicts = homeTypes.map((t) => {
        const ok = types.some((s) => fits(t, s));
        return { plug: t, fits: ok };
      });
      const allFit = verdicts.every((v) => v.fits), noneFit = verdicts.every((v) => !v.fits);
      const adapter = allFit ? 'no adapter needed' : noneFit ? `you need an adapter: plugs from ${home.name} (${homeTypes.join(', ')}) do not fit` : verdicts.map((v) => `type ${v.plug} plugs ${v.fits ? 'fit' : 'need an adapter'}`).join('; ');
      // A country with two voltages (Brazil 127/220 V) can never be called safe as a whole:
      // which one a socket gives depends on the region, and at home it depends on the device.
      const there = new Set(band(volts)), atHome = new Set(band(homeVolts));
      const voltage = there.size > 1
        ? `voltage depends on the region: ${dest.name} has ${volts} V sockets (${homeVolts} V at home); check the voltage where you stay: chargers marked 100-240 V are fine on either, anything else needs a converter where the voltage differs from its label`
        : atHome.size > 1
          ? `voltage depends on your device: ${home.name} uses ${homeVolts} V, ${dest.name} ${volts} V; chargers marked 100-240 V are fine, anything else must be rated for ${volts} V or needs a converter`
          : [...there][0] === [...atHome][0] ? `same voltage range (${homeVolts} V at home): no converter needed`
            : `different voltage (${homeVolts} V at home, ${volts} V there): chargers marked 100-240 V are fine with an adapter; anything else needs a voltage converter`;
      const frequency = homeHz === hz || hz.includes('/') || homeHz.includes('/') ? undefined : `mains frequency differs (${homeHz} Hz at home): mains-timed clocks and some motors may run fast or slow`;
      lines.push('', `from ${home.name}: ${adapter}`, voltage, ...(frequency ? [frequency] : []));
      Object.assign(data, { from: home.name, adapter, voltageAdvice: voltage, frequencyAdvice: frequency });
    }
    return { text: lines.join('\n'), data };
  },
};

// ---------------------------------------------------------------- tipping

/** ISO code: restaurants; taxis; hotels; anything else worth knowing. */
const TIPS: Record<string, [string, string, string, string?]> = {
  US: ['15 to 20% of the bill before tax for table service; expected, as staff wages rely on it', 'about 15 to 20%', 'a few dollars a night for housekeeping; a dollar or two per bag for porters', 'Bars: a dollar or two a drink.'],
  CA: ['15 to 20% for table service; expected', 'about 10 to 15%', 'a few dollars a night for housekeeping'],
  MX: ['10 to 15% in restaurants', 'not expected; round up', 'a small amount a night for housekeeping', 'Tip in pesos where you can.'],
  GB: ['10 to 12.5% if no service charge is on the bill; check first, it is often added', 'round up, or about 10%', 'not expected', 'No tip for drinks ordered at a pub bar.'],
  IE: ['10 to 12.5% for table service if no service charge is added', 'round up', 'not expected'],
  FR: ['service is included by law; leave small change or up to 5 to 10% for good service', 'round up', 'not expected'],
  DE: ['round up, about 5 to 10%; say the total you want to pay as you hand over the money', 'round up, about 10%', 'a little for housekeeping is welcome'],
  AT: ['round up, about 5 to 10%, told to the server when paying', 'round up', 'not expected'],
  CH: ['service is included by law; round up for good service', 'round up', 'not expected'],
  IT: ['not expected; a cover charge (coperto) is often on the bill; round up or leave a few euros', 'round up', 'not expected'],
  ES: ['not expected; leave small change, or 5 to 10% for great service', 'round up', 'not expected'],
  PT: ['5 to 10% is appreciated', 'round up', 'not expected'],
  NL: ['round up, or 5 to 10% for good service', 'round up', 'not expected'],
  BE: ['service is included; round up', 'round up', 'not expected'],
  SE: ['service is included; round up for great service', 'not expected', 'not expected'], NO: ['service is included; round up for great service', 'not expected', 'not expected'],
  DK: ['service is included; round up for great service', 'not expected', 'not expected'], FI: ['service is included; tipping is not expected', 'not expected', 'not expected'],
  IS: ['service is included; tipping is not expected', 'not expected', 'not expected'],
  GR: ['5 to 10%, left on the table', 'round up', 'a little for housekeeping is welcome'],
  TR: ['5 to 10% in restaurants', 'round up', 'a little for porters'],
  PL: ['about 10% in restaurants', 'round up', 'not expected'], CZ: ['about 10% in restaurants', 'round up', 'not expected'],
  HU: ['10 to 15%; check the bill, a service charge is often added', 'about 10%', 'not expected'],
  RU: ['about 10% in restaurants', 'round up', 'not expected'],
  JP: ['no tipping: service is part of the price, and a tip can cause confusion', 'no tipping', 'no tipping'],
  CN: ['not customary, except with tour guides and in some hotels for foreign visitors', 'not customary', 'not customary'],
  KR: ['not customary', 'not customary', 'not customary'],
  TW: ['not customary; upmarket restaurants add a 10% service charge', 'not customary', 'not customary'],
  HK: ['a 10% service charge is usually added; leave small change on top if you like', 'round up', 'a little for porters'],
  SG: ['a 10% service charge is added to most bills; no tip needed', 'not expected', 'not expected'],
  MY: ['a service charge is often added; tipping is not expected', 'not expected', 'not expected'],
  TH: ['not required; round up or leave a little in restaurants', 'round up', 'a little for porters and housekeeping'],
  VN: ['not traditional, but 5 to 10% is welcome in places used to visitors', 'round up', 'a little for porters'],
  ID: ['a 5 to 10% service charge is often added; small tips are welcome', 'round up', 'a little for porters'],
  PH: ['10% if no service charge is on the bill', 'round up', 'a little for porters'],
  IN: ['5 to 10% if no service charge is on the bill', 'round up', 'a little for porters', 'Guides and drivers on tours are usually tipped.'],
  AE: ['a service charge is often included; otherwise 10 to 15%', 'round up', 'a little for porters'],
  IL: ['10 to 15% in restaurants', 'not expected; round up', 'a little for housekeeping'],
  EG: ['10 to 15%; small tips are expected for many services', 'round up', 'a little for porters and housekeeping'],
  MA: ['about 10%; small tips are usual for many services', 'round up', 'a little for porters'],
  ZA: ['10 to 15% in restaurants', 'about 10%', 'a little for porters', 'A small tip for petrol-station attendants and car guards is usual.'],
  KE: ['about 10% if no service charge is added', 'not expected', 'a little for porters', 'Safari guides and drivers are usually tipped per day.'],
  TZ: ['about 10% if no service charge is added', 'not expected', 'a little for porters', 'Safari guides and mountain crews are usually tipped per day.'],
  AU: ['not expected; about 10% for great service is appreciated', 'round up', 'not expected'],
  NZ: ['not expected; a little for great service is appreciated', 'not expected', 'not expected'],
  BR: ['a 10% service charge is usually on the bill; nothing more is needed', 'round up', 'a little for porters'],
  AR: ['about 10%, often in cash', 'round up', 'a little for porters'],
  CL: ['10% is usually suggested on the bill', 'not expected', 'a little for porters'],
  CO: ['10% is often suggested on the bill and is voluntary', 'not expected', 'a little for porters'],
  PE: ['about 10% in restaurants', 'not expected; agree the fare first', 'a little for porters'],
};

export const tipping: Engine = {
  id: 'travel-tipping',
  params: { country: { type: 'string', required: true, description: 'A country name or code, such as Japan or JP.' } },
  run({ country }) {
    const c = findCountry(country);
    const row = TIPS[c.iso2];
    if (!row) throw new ToolError(`No tipping notes for ${c.name}; this tool covers ${Object.keys(TIPS).length} countries`);
    const [restaurants, taxis, hotels, also] = row;
    const lines = [`${c.name}`, `restaurants: ${restaurants}`, `taxis: ${taxis}`, `hotels: ${hotels}`, ...(also ? [`also: ${also}`] : []), 'General guidance only: customs differ by place and change over time.'];
    return { text: lines.join('\n'), data: { country: c.name, restaurants, taxis, hotels, also } };
  },
};

// ---------------------------------------------------------------- random country

const CONTINENTS: Record<string, string> = { AF: 'Africa', AS: 'Asia', EU: 'Europe', NA: 'North America', SA: 'South America', OC: 'Oceania', AN: 'Antarctica' };
/** The flag emoji: the two regional-indicator letters of the ISO code. */
const flag = (iso: string) => String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

export const randomCountry: Engine = {
  id: 'random-country',
  params: {
    count: num('How many countries, 1 to 50.', 1),
    continent: { type: 'enum', values: ['any', ...Object.values(CONTINENTS).filter((c) => c !== 'Antarctica')], default: 'any', description: 'Draw only from one continent.' },
    seed: { type: 'string', default: '', description: 'Any text; the same seed gives the same countries. Empty is random.' },
  },
  run({ count, continent, seed }) {
    need(Number.isInteger(count) && count >= 1 && count <= 50, '"count" must be a whole number from 1 to 50');
    const pool = allCountries().filter((c) => continent === 'any' || CONTINENTS[c.continent] === continent).sort((a, b) => a.iso2.localeCompare(b.iso2));
    need(count <= pool.length, `There are only ${pool.length} countries to draw from`);
    const random = randomSource(seed);
    const left = [...pool], picked: Country[] = [];
    while (picked.length < count) picked.push(left.splice(Math.floor(random() * left.length), 1)[0]!);
    const rows = picked.map((c) => ({ name: c.name, flag: flag(c.iso2), code: c.iso2, capital: c.capital, continent: CONTINENTS[c.continent]!, population: c.population, currency: c.currency }));
    return { text: rows.map((r) => `${r.flag} ${r.name} (${r.code}), capital ${r.capital}, ${r.continent}`).join('\n'), data: { countries: rows } };
  },
};
