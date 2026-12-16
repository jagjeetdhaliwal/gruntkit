// Size charts: clothing sizes between countries, bra sizes from measurements or between
// countries, and paper sizes (ISO 216 A, B and C, JIS B and North American).
import { ToolError, type Engine } from '../../registry.ts';
import { need, num, optNum, out, roundTo } from '../calc/util.ts';

// ----- clothing sizes -----

// Women's dresses, tops and coats: one row per size, columns in SYSTEMS order. UK and Australia match.
const WOMEN_SYSTEMS = ['us', 'uk', 'au', 'eu', 'fr', 'it', 'jp'] as const;
const WOMEN: number[][] = [
  [0, 4, 4, 30, 32, 36, 3], [2, 6, 6, 32, 34, 38, 5], [4, 8, 8, 34, 36, 40, 7], [6, 10, 10, 36, 38, 42, 9],
  [8, 12, 12, 38, 40, 44, 11], [10, 14, 14, 40, 42, 46, 13], [12, 16, 16, 42, 44, 48, 15], [14, 18, 18, 44, 46, 50, 17],
  [16, 20, 20, 46, 48, 52, 19], [18, 22, 22, 48, 50, 54, 21], [20, 24, 24, 50, 52, 56, 23],
];

const LABEL: Record<string, string> = {
  us: 'US', uk: 'UK', au: 'Australia', eu: 'EU (Germany)', fr: 'France', it: 'Italy', jp: 'Japan', in: 'inches', cm: 'cm',
};

export const clothingSize: Engine = {
  id: 'home-clothing-size',
  params: {
    category: { type: 'enum', values: ['women', 'men-suits', 'men-shirts', 'men-trousers'], default: 'women', description: 'women: dresses, tops and coats; men-suits: jackets and coats by chest; men-shirts: collar size; men-trousers: waist.', valueLabels: { women: "Women's", 'men-suits': "Men's suits", 'men-shirts': "Men's shirts", 'men-trousers': "Men's trousers" } },
    size: num('The size you know.'),
    from: { type: 'enum', values: ['us', 'uk', 'au', 'eu', 'fr', 'it', 'jp', 'cm'], default: 'us', description: 'System of "size". Men\'s US and UK sizes are inches; "cm" is for a shirt collar.', valueLabels: { au: LABEL.au!, eu: LABEL.eu!, fr: LABEL.fr!, it: LABEL.it!, jp: LABEL.jp!, cm: 'cm (shirt collar)' } },
  },
  run({ category, size, from }) {
    if (category === 'women') {
      const col = WOMEN_SYSTEMS.indexOf(from as typeof WOMEN_SYSTEMS[number]);
      need(col >= 0, 'Women\'s sizes are us, uk, au, eu, fr, it or jp');
      const row = WOMEN.find((r) => r[col] === size);
      if (!row) throw new ToolError(`${size} is not a ${LABEL[from]} women's size on this chart (${WOMEN.map((r) => r[col]).join(', ')})`);
      const sizes = Object.fromEntries(WOMEN_SYSTEMS.map((s, i) => [s, row[i]!]));
      return out({ ...sizes, note: 'A common conversion chart for dresses, tops and coats; brands cut differently, so check the brand\'s own measurements.' });
    }
    if (category === 'men-shirts') {
      need(['us', 'uk', 'eu', 'cm'].includes(from), 'Collar sizes are us or uk (inches), or eu or cm');
      const inches = from === 'us' || from === 'uk' ? size : size / 2.54;
      need(inches >= 12 && inches <= 22, 'Collar sizes run from about 12 to 22 inches (30 to 56 cm)');
      const usNearest = Math.round(inches * 2) / 2;
      // The EU size comes from the inches themselves, not from the half-inch US size: EU 40 is 15.75 in, which would round to 15.5 and back to 39.
      return out({ us: usNearest, uk: usNearest, eu: Math.round(inches * 2.54), note: 'Collar size: inches in the US and UK, centimetres in Europe (inches × 2.54, rounded).' });
    }
    if (category === 'men-suits') {
      need(['us', 'uk', 'eu', 'it', 'fr'].includes(from), 'Suit sizes are us or uk (chest in inches), or eu, it or fr');
      const chest = from === 'us' || from === 'uk' ? size : size - 10;
      need(Number.isInteger(chest) && chest >= 32 && chest <= 56, 'Suit sizes run from a 32 to a 56 inch chest (EU 42 to 66), in whole numbers');
      return out({ us: chest, uk: chest, eu: chest + 10, chestCm: roundTo(chest * 2.54, 1), note: 'Jacket size is the chest in inches in the US and UK; European sizes are the chest in inches plus 10 (a 40R is a 50).' });
    }
    need(['us', 'uk', 'eu'].includes(from), 'Trouser sizes are us or uk (waist in inches), or eu');
    const waist = from === 'eu' ? size - 16 : size;
    need(Number.isInteger(waist) && waist >= 26 && waist <= 50, 'Trouser waists run from 26 to 50 inches (EU 42 to 66), in whole numbers');
    return out({ us: waist, uk: waist, eu: waist + 16, waistCm: roundTo(waist * 2.54, 1), note: 'Trouser size is the waist in inches in the US and UK; European sizes are the waist in inches plus 16 (a 32 is a 48).' });
  },
};

// ----- bra sizes -----

const CUPS: Record<string, string[]> = {
  uk: ['AA', 'A', 'B', 'C', 'D', 'DD', 'E', 'F', 'FF', 'G', 'GG', 'H', 'HH', 'J', 'JJ', 'K'],
  us: ['AA', 'A', 'B', 'C', 'D', 'DD', 'DDD', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'],
  eu: ['AA', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'],
};
CUPS.au = CUPS.uk!;
CUPS.fr = CUPS.eu!;

// Bands from the UK/US inch band.
const BAND = {
  uk: (b: number) => b, us: (b: number) => b, eu: (b: number) => 2.5 * b - 10, fr: (b: number) => 2.5 * b + 5, au: (b: number) => b - 22,
};
const BAND_BACK = {
  uk: (b: number) => b, us: (b: number) => b, eu: (b: number) => (b + 10) / 2.5, fr: (b: number) => (b - 5) / 2.5, au: (b: number) => b + 22,
};
type System = keyof typeof BAND;
const SYSTEMS: System[] = ['uk', 'us', 'eu', 'fr', 'au'];
// "a UK band size", "an Australian band size".
const SYSTEM_NAME: Record<System, string> = { uk: 'a UK', us: 'a US', eu: 'an EU', fr: 'a French', au: 'an Australian' };
// The chart's bands, 26 to 50 inches in steps of 2, written in a country's system.
const bandsIn = (s: System) => Array.from({ length: 13 }, (_, i) => BAND[s](26 + 2 * i));

function sizesFor(band: number, cup: number) {
  return Object.fromEntries(SYSTEMS.map((s) => [s, `${BAND[s](band)}${CUPS[s]![cup]}`]));
}

export const braSize: Engine = {
  id: 'home-bra-size',
  params: {
    underbust: optNum('Measurement snugly round the ribcage, under the bust; with "bust", works out a size.'),
    bust: optNum('Measurement loosely round the fullest part of the bust.'),
    unit: { type: 'enum', values: ['in', 'cm'], default: 'in', description: 'Unit of the measurements.' },
    size: { type: 'string', description: 'Or a size you wear, such as 34C or 75C, to convert between countries.' },
    from: { type: 'enum', values: SYSTEMS, default: 'uk', description: 'Country system of "size".', valueLabels: { fr: LABEL.fr!, au: LABEL.au! } },
  },
  run({ underbust, bust, unit, size, from }) {
    let band: number;
    let cup: number;
    let smallest: string | undefined;
    if (size !== undefined && String(size).trim() !== '') {
      need(underbust === undefined && bust === undefined, 'Give either measurements or a size, not both');
      const m = /^\s*(\d{1,3})\s*([A-Za-z]{1,3})\s*$/.exec(String(size));
      need(m, 'Write the size as a band and a cup, such as 34C or 75B');
      band = BAND_BACK[from as System](Number(m[1]));
      const bands = bandsIn(from as System);
      need(Number.isInteger(band) && band % 2 === 0 && band >= 26 && band <= 50, `${m[1]} is not ${SYSTEM_NAME[from as System]} band size: they run ${bands[0]} to ${bands.at(-1)} in steps of ${bands[1]! - bands[0]!} (${bands.slice(3, 6).join(', ')} …)`);
      cup = CUPS[from]!.indexOf(m[2]!.toUpperCase());
      need(cup >= 0, `${m[2]} is not ${SYSTEM_NAME[from as System]} cup (${CUPS[from]!.join(', ')})`);
    } else {
      need(underbust !== undefined && bust !== undefined, 'Give "underbust" and "bust" measurements, or a "size"');
      const k = unit === 'cm' ? 1 / 2.54 : 1;
      const under = underbust * k;
      const full = bust * k;
      need(under >= 24 && under <= 52, 'The underbust is outside the usual range (24 to 52 inches)');
      need(full > under, '"bust" must be larger than "underbust"');
      band = 2 * Math.round(under / 2);
      cup = Math.round(full - band);
      // The band rounds up by up to an inch, so a bust just above the underbust can come out under the band: that is the smallest cup.
      if (cup < 0) {
        cup = 0;
        smallest = `Your bust (${roundTo(full, 2)} in) is less than the band (${band} in), so the cup is the smallest on the chart, AA${band > 26 ? `; if the band feels loose, try the band below (${sizesFor(band - 2, 1).uk})` : ''}.`;
      }
      need(cup < 16, 'The difference between bust and band is beyond the cup chart (up to 15 inches)');
    }
    const sister = [cup + 1 < 16 && band > 26 ? sizesFor(band - 2, cup + 1).uk : undefined, cup > 0 && band < 50 ? sizesFor(band + 2, cup - 1).uk : undefined].filter(Boolean);
    return out({
      ...sizesFor(band, cup), sisterSizesUk: sister, smallestCup: smallest,
      note: 'Band from the underbust in inches rounded to an even number; each inch between bust and band is one cup. Brands fit differently, so try sister sizes (band down, cup up, or the reverse) when the band or cup feels wrong.',
    });
  },
};

// ----- paper sizes -----

const MM_PER_IN = 25.4;

function halve(name: string, w: number, h: number, count: number): [string, [number, number]][] {
  const list: [string, [number, number]][] = [];
  for (let i = 0; i <= count; i += 1) {
    list.push([`${name}${i}`, [w, h]]);
    [w, h] = [Math.floor(h / 2), w];
  }
  return list;
}

// ISO 216 series: each size is the one before cut in half, rounded down to whole millimetres.
const PAPER = new Map<string, { mm?: [number, number]; inch?: [number, number] }>([
  ...halve('a', 841, 1189, 10).map(([n, mm]) => [n, { mm }] as const),
  ...halve('b', 1000, 1414, 10).map(([n, mm]) => [n, { mm }] as const),
  ...halve('c', 917, 1297, 10).map(([n, mm]) => [n, { mm }] as const),
  ...halve('jis-b', 1030, 1456, 10).map(([n, mm]) => [n, { mm }] as const),
  ['letter', { inch: [8.5, 11] }], ['legal', { inch: [8.5, 14] }], ['tabloid', { inch: [11, 17] }], ['ledger', { inch: [17, 11] }],
  ['executive', { inch: [7.25, 10.5] }], ['half-letter', { inch: [5.5, 8.5] }], ['junior-legal', { inch: [5, 8] }],
  ['ansi-a', { inch: [8.5, 11] }], ['ansi-b', { inch: [11, 17] }], ['ansi-c', { inch: [17, 22] }], ['ansi-d', { inch: [22, 34] }], ['ansi-e', { inch: [34, 44] }],
  ['dl', { mm: [110, 220] }],
]);

export const paperSize: Engine = {
  id: 'home-paper-size',
  params: {
    size: { type: 'string', default: 'A4', description: 'A paper size: A0 to A10, B0 to B10, C0 to C10 (envelopes), JIS-B0 to JIS-B10, Letter, Legal, Tabloid, Ledger, Executive, Half-letter, Junior-legal, ANSI-A to ANSI-E or DL; or "all" for the table.' },
    dpi: num('Dots per inch for the pixel size: 300 for print, 96 for screens.', 300),
    orientation: { type: 'enum', values: ['portrait', 'landscape'], default: 'portrait', description: 'Portrait gives the short side first.' },
  },
  run({ size, dpi, orientation }) {
    need(dpi > 0 && dpi <= 10000, '"dpi" must be above 0 and at most 10000');
    const key = String(size).trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/^jis(\d)/, 'jis-b$1').replace(/^jisb/, 'jis-b').replace(/^us-/, '');
    const describe = (name: string) => {
      const spec = PAPER.get(name)!;
      let [wIn, hIn] = spec.mm ? spec.mm.map((v) => v / MM_PER_IN) as [number, number] : spec.inch!;
      let [wMm, hMm] = spec.mm ?? [spec.inch![0] * MM_PER_IN, spec.inch![1] * MM_PER_IN];
      if ((orientation === 'landscape') !== (wMm > hMm)) { [wIn, hIn] = [hIn, wIn]; [wMm, hMm] = [hMm, wMm]; }
      return {
        name: /^(a|b|c)\d+$|^jis-b\d+$|^ansi-[a-e]$|^dl$/.test(name)
          ? name.toUpperCase()
          : name.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '), mm: [roundTo(wMm, 1), roundTo(hMm, 1)], inches: [roundTo(wIn, 2), roundTo(hIn, 2)],
        points: [roundTo(wIn * 72, 2), roundTo(hIn * 72, 2)], pixels: [Math.round(wIn * dpi), Math.round(hIn * dpi)],
      };
    };
    if (key === 'all') {
      const rows = [...PAPER.keys()].map(describe);
      return {
        text: rows.map((r) => `${r.name}: ${r.mm[0]} × ${r.mm[1]} mm, ${r.inches[0]} × ${r.inches[1]} in, ${r.pixels[0]} × ${r.pixels[1]} px at ${dpi} dpi`).join('\n'),
        data: { sizes: rows, dpi },
      };
    }
    if (!PAPER.has(key)) throw new ToolError(`Unknown paper size "${String(size).slice(0, 30)}"; try A4, B5, C5, JIS-B5, Letter, Legal, Tabloid or "all"`);
    const r = describe(key);
    return out({
      size: r.name, millimetres: `${r.mm[0]} × ${r.mm[1]}`, centimetres: `${roundTo(r.mm[0]! / 10, 2)} × ${roundTo(r.mm[1]! / 10, 2)}`,
      inches: `${r.inches[0]} × ${r.inches[1]}`, points: `${r.points[0]} × ${r.points[1]}`, pixels: `${r.pixels[0]} × ${r.pixels[1]} at ${dpi} dpi`,
      aspectRatio: roundTo(Math.max(...r.mm) / Math.min(...r.mm), 4),
      note: /^(a|b|c|jis-b)\d/.test(key)
        ? 'ISO 216 and JIS sizes keep a √2 (1.414) ratio, so halving one gives the next. A point is 1/72 inch.'
        : 'North American sizes are defined in inches. A point is 1/72 inch.',
    });
  },
};
