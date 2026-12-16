// Around the house: air-conditioner sizing, pool and tank volumes, solar panels, TV size and
// viewing distance, splitting rent between rooms, watts, amps and kVA, and fuel economy.
import { capitalised } from '../../value-labels.ts';
import type { Engine } from '../../registry.ts';
import { need, num, optNum, out, positive, roundTo, ceilUp } from '../calc/util.ts';
import { readAmount } from '../money/fixed.ts';

const FT = 0.3048;
const FT2 = FT * FT;
const US_GAL_L = 3.785411784; // litres, exact
const IMP_GAL_L = 4.54609; // litres, exact
const MILE_KM = 1.609344; // exact
const up = ceilUp;

// ----- air conditioner (BTU) -----

// ENERGY STAR room air conditioner sizing chart: [area up to (ft²), BTU per hour].
const BTU_CHART: [number, number][] = [
  [150, 5000], [250, 6000], [300, 7000], [350, 8000], [400, 9000], [450, 10000], [550, 12000],
  [700, 14000], [1000, 18000], [1200, 21000], [1400, 23000], [1500, 24000], [2000, 30000], [2500, 34000],
];

export const btu: Engine = {
  id: 'home-btu',
  formula: {
    lines: ['BTU = base + 600 × max(people − 2, 0)', 'kW = BTU × 0.00029307107', 'tons = BTU ÷ 12000'],
    where: {
      BTU: 'the cooling needed, in BTU an hour', kW: 'the same in kilowatts', tons: 'the same in tons of refrigeration',
      base: 'the BTU an hour for the floor area, from the sizing chart, which the result names', people: 'the people who usually use the room',
    },
    assumes: [
      'The base comes from the ENERGY STAR room air conditioner sizing chart, which gives a figure for each range of floor area.',
      'A shaded room takes 10% off the base and a sunny one adds 10%; a kitchen adds 4,000 BTU an hour.',
      'The BTU are rounded to a whole number, and the kilowatts and tons to two decimal places.',
    ],
    inputs: { base: 'data:baseFromChart', people: 'people' },
    results: { BTU: 'btuPerHour', kW: 'kilowatts', tons: 'tons' },
    within: { BTU: 0.5, kW: 0.005, tons: 0.005 },
    cases: [{ area: 20 }, { area: 34, people: 4 }, { area: 520, unit: 'ft2', people: 5 }, { area: 12.5, people: 3 }],
    covers: (args) => args.sun === 'normal' && !args.kitchen,
  },
  params: {
    area: num('Floor area of the room.'),
    unit: { type: 'enum', values: ['m2', 'ft2'], default: 'm2', description: 'Unit of the area.' },
    sun: { type: 'enum', values: ['normal', 'shaded', 'sunny'], default: 'normal', description: 'shaded takes 10% off; sunny adds 10%.' },
    people: num('People who usually use the room; each beyond two adds 600 BTU/h.', 2),
    kitchen: { type: 'boolean', default: false, description: 'The room is a kitchen: adds 4,000 BTU/h.' },
  },
  run({ area, unit, sun, people, kitchen }) {
    positive('area', area);
    need(Number.isInteger(people) && people >= 1, '"people" must be a whole number, 1 or more');
    const ft2 = unit === 'm2' ? area / FT2 : area;
    // The chart starts at 100 ft²; a smaller room still takes the smallest unit made.
    const small = ft2 < 100;
    const row = BTU_CHART.find(([upTo]) => ft2 < upTo);
    need(row, 'Above 2,500 ft² (232 m²) a room unit is the wrong tool: ask for a whole-house load calculation (ACCA Manual J)');
    const base = row[1];
    let total = base * (sun === 'shaded' ? 0.9 : sun === 'sunny' ? 1.1 : 1);
    total += Math.max(0, people - 2) * 600 + (kitchen ? 4000 : 0);
    return out({
      btuPerHour: Math.round(total), baseFromChart: base, kilowatts: roundTo(total * 0.00029307107, 2), tons: roundTo(total / 12000, 2),
      areaFt2: roundTo(ft2, 1),
      note: (small ? 'The chart starts at 100 ft² (9.3 m²); a smaller room takes its first row, the smallest units made (5,000 BTU/h). ' : '') + 'From the ENERGY STAR room air conditioner sizing chart and its adjustments. High ceilings, poor insulation and hot climates need more; a unit far too big cools in short bursts and leaves the air damp.',
    });
  },
};

// ----- pool and aquarium volume -----

// Available chlorine per unit of product: grams per litre for liquids, a fraction of weight for solids.
const CHLORINE: Record<string, { perUnit: number; liquid: boolean; label: string }> = {
  'liquid-10': { perUnit: 100, liquid: true, label: 'liquid chlorine (10% sodium hypochlorite)' },
  'liquid-12.5': { perUnit: 125, liquid: true, label: 'liquid chlorine (12.5% sodium hypochlorite)' },
  'cal-hypo-65': { perUnit: 0.65, liquid: false, label: 'calcium hypochlorite (65%)' },
  'dichlor-56': { perUnit: 0.56, liquid: false, label: 'dichlor granules (56%)' },
  'trichlor-90': { perUnit: 0.9, liquid: false, label: 'trichlor (90%)' },
};

export const poolVolume: Engine = {
  id: 'home-pool-volume',
  formula: [
    {
      title: 'Rectangle',
      when: { shape: 'rectangle' },
      lines: ['V = l × w × d', 'litres = V × 1000', 'gal = litres ÷ 3.785411784'],
      where: { V: 'the volume of water in cubic metres', litres: 'the volume in litres', gal: 'the volume in US gallons', l: 'the length in metres', w: 'the width in metres', d: 'the depth of the water in metres' },
      assumes: ['For a sloping pool the depth is the average of the shallow end and the deep end.', 'Sizes in feet, centimetres or inches are turned into metres first.', 'A US gallon is 3.785411784 litres.'],
      inputs: { l: 'length', w: 'width', d: 'depth' },
      results: { V: 'cubicMetres', litres: 'litres', gal: 'usGallons' },
      within: { V: 0.0005, litres: 0.5, gal: 0.5 },
      cases: [{ length: 8, width: 4, depth: 1.5 }, { length: 10.5, width: 4.2, depth: 1.35 }, { length: 1.2, width: 0.45, depth: 0.5 }],
      covers: (args) => args.unit === 'm' && args.deepEnd === undefined,
    },
    {
      title: 'Round',
      when: { shape: 'round' },
      lines: ['V = π × (D ÷ 2)² × d', 'litres = V × 1000', 'gal = litres ÷ 3.785411784'],
      where: { V: 'the volume of water in cubic metres', litres: 'the volume in litres', gal: 'the volume in US gallons', D: 'the diameter in metres', d: 'the depth of the water in metres' },
      assumes: ['For a sloping pool the depth is the average of the shallow end and the deep end.', 'Sizes in feet, centimetres or inches are turned into metres first.', 'A US gallon is 3.785411784 litres.'],
      inputs: { D: 'length', d: 'depth' },
      results: { V: 'cubicMetres', litres: 'litres', gal: 'usGallons' },
      within: { V: 0.0005, litres: 0.5, gal: 0.5 },
      cases: [{ shape: 'round', length: 4.5, depth: 1.2 }, { shape: 'round', length: 7.3, depth: 1.32 }, { shape: 'round', length: 3.66, depth: 0.9 }],
      covers: (args) => args.unit === 'm' && args.deepEnd === undefined,
    },
    {
      title: 'Oval',
      when: { shape: 'oval' },
      lines: ['V = π × (l ÷ 2) × (w ÷ 2) × d', 'litres = V × 1000', 'gal = litres ÷ 3.785411784'],
      where: { V: 'the volume of water in cubic metres', litres: 'the volume in litres', gal: 'the volume in US gallons', l: 'the length in metres, across the longest part', w: 'the width in metres, across the widest part', d: 'the depth of the water in metres' },
      assumes: ['For a sloping pool the depth is the average of the shallow end and the deep end.', 'Sizes in feet, centimetres or inches are turned into metres first.', 'A US gallon is 3.785411784 litres.'],
      inputs: { l: 'length', w: 'width', d: 'depth' },
      results: { V: 'cubicMetres', litres: 'litres', gal: 'usGallons' },
      within: { V: 0.0005, litres: 0.5, gal: 0.5 },
      cases: [{ shape: 'oval', length: 8, width: 4, depth: 1.4 }, { shape: 'oval', length: 9.1, width: 4.6, depth: 1.25 }, { shape: 'oval', length: 5.5, width: 3.2, depth: 1.1 }],
      covers: (args) => args.unit === 'm' && args.deepEnd === undefined,
    },
  ],
  params: {
    shape: { type: 'enum', values: ['rectangle', 'round', 'oval'], default: 'rectangle', description: 'rectangle: length × width; round: diameter in "length"; oval: the two full axes in "length" and "width".' },
    unit: { type: 'enum', values: ['m', 'ft', 'cm', 'in'], default: 'm', description: 'Unit of every size: m or ft for pools, cm or in for aquariums.' },
    length: num('Length, or diameter for a round pool.'),
    width: optNum('Width (not needed for round).'),
    depth: num('Water depth; for a sloping pool, the shallow end.'),
    deepEnd: optNum('Depth at the deep end, if it slopes; the average of the two is used.'),
    raiseChlorinePpm: optNum('Raise free chlorine by this many ppm (mg/L), to get a dose.'),
    product: { type: 'enum', values: Object.keys(CHLORINE), default: 'liquid-12.5', description: 'Chlorine product for the dose.', valueLabels: Object.fromEntries(Object.entries(CHLORINE).map(([key, { label }]) => [key, capitalised(label)])) },
  },
  run({ shape, unit, length, width, depth, deepEnd, raiseChlorinePpm, product }) {
    positive('length', length); positive('depth', depth);
    if (deepEnd !== undefined) positive('deepEnd', deepEnd);
    const toM = { m: 1, ft: FT, cm: 0.01, in: 0.0254 }[unit as 'm']!;
    const avg = deepEnd === undefined ? depth : (depth + deepEnd) / 2;
    let surface: number;
    if (shape === 'round') surface = Math.PI * (length / 2) ** 2;
    else {
      need(width !== undefined, `A ${shape} pool needs "width"`);
      positive('width', width);
      surface = shape === 'oval' ? Math.PI * (length / 2) * (width / 2) : length * width;
    }
    const m3 = surface * avg * toM ** 3;
    const litres = m3 * 1000;
    let dose: Record<string, unknown> = {};
    if (raiseChlorinePpm !== undefined) {
      positive('raiseChlorinePpm', raiseChlorinePpm);
      const grams = (litres * raiseChlorinePpm) / 1000;
      const spec = CHLORINE[product]!;
      dose = {
        availableChlorineGrams: roundTo(grams, 1),
        dose: spec.liquid ? `${roundTo(grams / spec.perUnit, 2)} L of ${spec.label}` : `${roundTo(grams / spec.perUnit, 0)} g of ${spec.label}`,
      };
    }
    return out({
      litres: roundTo(litres, 0), cubicMetres: roundTo(m3, 3), usGallons: roundTo(litres / US_GAL_L, 0), imperialGallons: roundTo(litres / IMP_GAL_L, 0),
      ...dose,
      note: raiseChlorinePpm === undefined
        ? 'Volume of water to the depth given; fill a little below the rim and use the real water depth.'
        : 'Dose = litres × ppm / 1000 grams of available chlorine, divided by the product\'s strength. Strengths differ by brand, so check the label, add it in stages and test the water.',
    });
  },
};

// ----- solar panels -----

export const solar: Engine = {
  id: 'home-solar',
  formula: [
    {
      title: 'Panels and what they make',
      lines: ['panels = ceil(use × offset ÷ 100 ÷ y × 1000 ÷ Wp)', 'use = E × 12', 'y = h × 365 × (1 − loss ÷ 100)', 'size = panels × Wp ÷ 1000', 'made = size × y'],
      where: {
        panels: 'the number of panels', use: 'the electricity used in a year, in kWh', E: 'the electricity used in a month, in kWh', offset: 'the share of the use to cover, in percent',
        y: 'the kWh that 1 kW of panels gives in a year', h: 'the peak sun hours in a day, averaged over the year', loss: 'the system losses in percent',
        Wp: 'the rated power of one panel in watts', size: 'the size of the system in kilowatts', made: 'the electricity made in a year, in kWh',
      },
      assumes: ['A year is 365 days.', 'A part of a panel is rounded up to a whole one.', 'Panels lose about 0.5% of their output a year as they age, which is left out.'],
      inputs: { E: 'monthlyKwh', offset: 'offsetPercent', h: 'sunHours', loss: 'lossesPercent', Wp: 'panelWatts' },
      results: { panels: 'panels', use: 'annualUseKwh', size: 'systemSizeKw', made: 'annualProductionKwh' },
      within: { use: 0.5, size: 0.005, made: 0.5 },
      cases: [{ monthlyKwh: 900, sunHours: 4.5 }, { monthlyKwh: 420, sunHours: 2.8, panelWatts: 435, lossesPercent: 12 }, { monthlyKwh: 650, sunHours: 5.2, panelWatts: 370, offsetPercent: 80 }],
    },
    {
      title: 'Cost and payback',
      lines: ['payback = cost ÷ saved', 'cost = panels × Wp × c × (1 − grant ÷ 100)', 'saved = min(made, E × 12) × price', 'made = panels × Wp ÷ 1000 × h × 365 × (1 − loss ÷ 100)'],
      where: {
        payback: 'the years the savings take to pay for the system', cost: 'the cost after grants and tax credits', saved: 'the money saved in a year',
        made: 'the electricity made in a year, in kWh', panels: 'the number of panels, from the formula above', Wp: 'the rated power of one panel in watts',
        c: 'the installed cost of one watt', grant: 'the grants or tax credits, as a percent of the cost', E: 'the electricity used in a month, in kWh',
        price: 'the price of one kWh', h: 'the peak sun hours in a day', loss: 'the system losses in percent',
      },
      assumes: [
        'Savings count only the electricity you would otherwise buy, at today’s price: nothing is earned for what is exported.',
        'Money is rounded to the cent and the payback to one decimal place.',
      ],
      inputs: { panels: 'data:panels', Wp: 'panelWatts', c: 'costPerWatt', grant: 'incentivePercent', E: 'monthlyKwh', price: 'electricityPrice', h: 'sunHours', loss: 'lossesPercent' },
      results: { payback: 'paybackYears', cost: 'netCost', saved: 'annualSavings' },
      within: { payback: 0.05, cost: 0.005, saved: 0.005 },
      cases: [{ monthlyKwh: 900, sunHours: 4.5, costPerWatt: 2.75, electricityPrice: 0.15, incentivePercent: 30 }, { monthlyKwh: 420, sunHours: 2.8, panelWatts: 435, costPerWatt: 1.9, electricityPrice: 0.31 }],
      covers: (args) => args.costPerWatt !== undefined && args.electricityPrice !== undefined,
    },
  ],
  params: {
    monthlyKwh: num('Electricity you use in a month, in kWh (from your bill).'),
    sunHours: num('Peak sun hours a day where you live, averaged over the year: about 2.5 to 3 in northern Europe, 4 to 6 in much of the US, Australia and India.', 4),
    panelWatts: num('Rated power of one panel, in watts.', 400),
    lossesPercent: num('System losses (wiring, inverter, heat, dirt), in percent; 14 is the PVWatts default.', 14),
    offsetPercent: num('Share of your use to cover, in percent.', 100),
    costPerWatt: optNum('Installed cost per watt, for a payback estimate.'),
    electricityPrice: optNum('What you pay per kWh, for savings and payback.'),
    incentivePercent: num('Grants or tax credits, as a percent of the cost.', 0),
  },
  run({ monthlyKwh, sunHours, panelWatts, lossesPercent, offsetPercent, costPerWatt, electricityPrice, incentivePercent }) {
    positive('monthlyKwh', monthlyKwh); positive('panelWatts', panelWatts);
    need(sunHours > 0 && sunHours <= 12, '"sunHours" must be above 0 and at most 12');
    need(lossesPercent >= 0 && lossesPercent < 100, '"lossesPercent" must be from 0 to under 100');
    need(offsetPercent > 0 && offsetPercent <= 200, '"offsetPercent" must be above 0 and at most 200');
    need(incentivePercent >= 0 && incentivePercent <= 100, '"incentivePercent" must be from 0 to 100');
    const annualUse = monthlyKwh * 12;
    const yieldPerKw = sunHours * 365 * (1 - lossesPercent / 100); // kWh a year from 1 kW of panels
    const neededKw = (annualUse * offsetPercent) / 100 / yieldPerKw;
    const panels = up((neededKw * 1000) / panelWatts);
    const systemKw = (panels * panelWatts) / 1000;
    const production = systemKw * yieldPerKw;
    let money: Record<string, unknown> = {};
    if (electricityPrice !== undefined) {
      positive('electricityPrice', electricityPrice);
      const savings = Math.min(production, annualUse) * electricityPrice;
      money = { annualSavings: roundTo(savings, 2) };
      if (costPerWatt !== undefined) {
        positive('costPerWatt', costPerWatt);
        const cost = systemKw * 1000 * costPerWatt * (1 - incentivePercent / 100);
        money = { ...money, netCost: roundTo(cost, 2), paybackYears: roundTo(cost / savings, 1) };
      }
    } else need(costPerWatt === undefined, '"costPerWatt" needs "electricityPrice" to work out the payback');
    return out({
      systemSizeKw: roundTo(systemKw, 2), panels, annualProductionKwh: roundTo(production, 0), annualUseKwh: roundTo(annualUse, 0),
      coversPercent: roundTo((production / annualUse) * 100, 1), roofAreaM2: roundTo(panels * 1.95, 1),
      ...money,
      note: 'Production = size × peak sun hours × 365 × (1 - losses). Savings count only the energy you would otherwise buy, at today\'s price; export tariffs, price rises and panel ageing (about 0.5% a year) are left out. Roof area assumes about 1.95 m² a panel.',
    });
  },
};

// ----- TV size and viewing distance -----

const SMPTE = 30; // degrees of view filled, SMPTE EG-18 minimum
const THX = 40; // THX recommended for a cinema feel
const ARCMIN = Math.tan(Math.PI / 180 / 60); // the eye resolves about 1 arc minute

export const tvSize: Engine = {
  id: 'home-tv-size',
  formula: [
    {
      title: 'Viewing distance for a screen size',
      lines: ['THX = w ÷ (2 × tan(20 × π ÷ 180))', 'SMPTE = w ÷ (2 × tan(15 × π ÷ 180))', 'w = D × 0.0254 × 16 ÷ √(16² + 9²)'],
      where: {
        THX: 'the distance at which the screen fills 40° of your view, in metres', SMPTE: 'the distance at which it fills 30°, in metres',
        w: 'the width of the screen in metres', D: 'the diagonal of the screen in inches',
      },
      assumes: [
        'The screen is 16:9, and an inch is 0.0254 m.',
        'THX recommends 40° of view for a cinema feel, and SMPTE 30° for everyday viewing.',
        'The results are rounded to two decimal places.',
      ],
      inputs: { D: 'size' },
      results: { THX: 'cinemaThx40', SMPTE: 'mixedSmpte30', w: 'screenWidth' },
      within: 0.005,
      cases: [{ size: 65 }, { size: 55 }, { size: 42.5 }, { size: 77 }],
      covers: (args) => args.size !== undefined && args.unit === 'in' && args.distanceUnit === 'm',
    },
    {
      title: 'Screen size for a viewing distance',
      lines: ['THX = d × 2 × tan(20 × π ÷ 180) × k', 'SMPTE = d × 2 × tan(15 × π ÷ 180) × k', 'k = √(16² + 9²) ÷ 16 ÷ 0.0254'],
      where: {
        THX: 'the diagonal that fills 40° of your view, in inches', SMPTE: 'the diagonal that fills 30°, in inches',
        d: 'the distance from your eyes to the screen in metres', k: 'the inches of diagonal for each metre of width of a 16:9 screen',
      },
      assumes: ['The results are rounded to a whole inch.'],
      inputs: { d: 'distance' },
      results: { THX: 'cinemaThx40', SMPTE: 'mixedSmpte30' },
      within: 0.5,
      cases: [{ distance: 2.5 }, { distance: 3.2 }, { distance: 1.8 }, { distance: 4.1 }],
      covers: (args) => args.distance !== undefined && args.unit === 'in' && args.distanceUnit === 'm',
    },
  ],
  params: {
    size: optNum('Screen diagonal, to get viewing distances.'),
    distance: optNum('Or the distance from your eyes to the screen, to get screen sizes.'),
    unit: { type: 'enum', values: ['in', 'cm'], default: 'in', description: 'Unit of the screen size you give and of the screen sizes returned: screens are sold in inches. The distance uses "distanceUnit".' },
    distanceUnit: { type: 'enum', values: ['m', 'ft', 'in', 'cm'], default: 'm', description: 'Unit of the distance you give and of the distances and screen width and height returned.' },
  },
  run({ size, distance, unit, distanceUnit }) {
    need((size === undefined) !== (distance === undefined), 'Give either "size" or "distance"');
    const toM = { m: 1, ft: FT, in: 0.0254, cm: 0.01 }[distanceUnit as 'm']!;
    const widthPerDiag = 16 / Math.hypot(16, 9);
    const span = (deg: number) => 2 * Math.tan((deg / 2) * (Math.PI / 180));
    const show = (m: number) => `${roundTo(m / toM, 2)} ${distanceUnit}`;
    if (size !== undefined) {
      positive('size', size);
      const diagM = size * (unit === 'in' ? 0.0254 : 0.01);
      const w = diagM * widthPerDiag;
      return out({
        screenWidth: show(w), screenHeight: show((w * 9) / 16),
        cinemaThx40: show(w / span(THX)), mixedSmpte30: show(w / span(SMPTE)),
        detailLimit4k: show(w / 3840 / ARCMIN), detailLimit1080p: show(w / 1920 / ARCMIN),
        note: 'For a 16:9 screen. 40° of view (THX) feels like a cinema; 30° (SMPTE) suits everyday TV. Sit closer than the detail limit for a resolution and you can see its pixels; farther and the extra resolution is wasted.',
      });
    }
    positive('distance', distance!);
    const d = distance! * toM;
    const diag = (w: number) => `${roundTo(w / widthPerDiag / (unit === 'in' ? 0.0254 : 0.01), 0)} ${unit}`;
    return out({
      cinemaThx40: diag(d * span(THX)), mixedSmpte30: diag(d * span(SMPTE)),
      smallestFor4kDetail: diag(d * ARCMIN * 3840), smallestFor1080pDetail: diag(d * ARCMIN * 1920),
      note: 'Diagonals of a 16:9 screen that fill 40° (THX, cinema feel) or 30° (SMPTE, everyday TV) of your view, and the size at which 4K or 1080p detail just becomes visible from this distance.',
    });
  },
};

// ----- fair rent split -----

/** Split whole cents so the shares add up exactly: largest remainders get the leftover cents. */
function splitCents(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (totalCents * w) / sum);
  const floors = raw.map((x) => Math.floor(x + 1e-9));
  let left = totalCents - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - floors[i]!, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floors[i]! += 1;
    left -= 1;
  }
  return floors;
}

export const rentSplit: Engine = {
  id: 'home-rent-split',
  formula: {
    lines: ['share = (s ÷ 100 × p ÷ Σ(P) + (1 − s ÷ 100) × a ÷ Σ(A)) × 100'],
    where: {
      share: 'the share of the rent a room pays, in percent', s: 'the part of the rent for the shared spaces, in percent', p: 'the people in the room',
      P: 'the people in each room of the home', a: 'the floor area of the room', A: 'the floor area of each bedroom',
    },
    assumes: [
      'The shared spaces are paid for equally by each person, and the rest of the rent by the area of each bedroom.',
      'The rent is then split by these shares to the cent, so that the amounts add up to the rent.',
      'The share is rounded to two decimal places.',
    ],
    // The room worked here is the first in the list; each room is worked the same way.
    inputs: { s: 'sharedPercent', p: 'data:shares.0.people', P: 'data:shares.*.people', a: 'data:shares.0.area', A: 'data:shares.*.area' },
    results: { share: 'shares.0.percent' },
    within: 0.005,
    cases: [{ rent: 2000, rooms: 'Sam 14\nAlex 10\nJo 12' }, { rent: 1850, rooms: 'Sam 14\nAlex 10 x2\nJo 12', sharedPercent: 40 }, { rent: 2400, rooms: 'Big 18.5 x2\nSmall 9\nMid 12.5\nBox 7', sharedPercent: 65 }],
  },
  params: {
    rent: num('Total rent for the home.'),
    rooms: { type: 'text', required: true, description: 'One bedroom per line: a name and its floor area (any unit), such as "Sam 14" or "Sam 14.5" (a decimal comma, 14,5, is read too). Add "x2" for a room two people share.' },
    sharedPercent: num('Part of the rent for the shared spaces (kitchen, living room, bathroom), split equally per person; the rest is split by bedroom size.', 50),
  },
  run({ rent, rooms, sharedPercent }) {
    positive('rent', rent);
    need(Number.isSafeInteger(Math.round(rent * 100)), '"rent" is too large to split to the cent; give at most 90 trillion');
    need(sharedPercent >= 0 && sharedPercent <= 100, '"sharedPercent" must be from 0 to 100');
    const list = String(rooms).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      // The area is the last number before any unit or "x2", read whole: "Sam 14,5" is Sam at 14.5, never "Sam 14" at 5.
      const m = /^(.*?)(?:[\s:;]+|,\s*)([\d.,]*\d)(?:\s*(?:m2|m²|ft2|ft²|sq\s*ft|sqft))?(?:\s*[x×]\s*(\d+))?$/i.exec(line);
      need(m, `Could not read "${line.slice(0, 40)}"; write a name and an area, such as "Sam 14"`);
      const { value: area, note } = readAmount(m[2]!, `"${line.slice(0, 40)}"`);
      const people = m[3] === undefined ? 1 : Number(m[3]);
      need(area > 0 && Number.isFinite(area), `"${line.slice(0, 40)}": the area must be a number greater than 0`);
      need(people >= 1 && people <= 10, `"${line.slice(0, 40)}": people in a room must be 1 to 10`);
      return { name: m[1]!.trim() || `Room`, area, people, note };
    });
    need(list.length >= 2, 'List at least two rooms');
    const totalArea = list.reduce((a, r) => a + r.area, 0);
    const heads = list.reduce((a, r) => a + r.people, 0);
    const weights = list.map((r) => (sharedPercent / 100) * (r.people / heads) + (1 - sharedPercent / 100) * (r.area / totalArea));
    const cents = splitCents(Math.round(rent * 100), weights);
    const shares = list.map((r, i) => ({ name: r.name, area: r.area, people: r.people, pays: cents[i]! / 100, percent: roundTo(weights[i]! * 100, 2) }));
    const text = [
      ...shares.map((s) => `${s.name}: ${s.pays.toFixed(2)} (${s.percent}%${s.people > 1 ? `, shared by ${s.people}` : ''})`),
      `total: ${(cents.reduce((a, b) => a + b, 0) / 100).toFixed(2)}`,
      `${sharedPercent}% of the rent is split equally per person for the shared spaces; the rest by bedroom area.`,
    ];
    const notes = list.flatMap((r) => (r.note ? [r.note] : []));
    return { text: [...text, ...notes].join('\n'), data: { shares, totalArea, sharedPercent, ...(notes.length ? { notes } : {}) } };
  },
};

// ----- watts, amps, volts and kVA -----

export const power: Engine = {
  id: 'home-power',
  formula: [
    {
      title: 'Single-phase AC: amps from watts',
      when: { phase: 'single' },
      lines: ['I = W ÷ (V × PF)'],
      where: { I: 'the current in amps', W: 'the real power in watts', V: 'the voltage in volts', PF: 'the power factor, from 0 to 1' },
      assumes: ['A heater or a kettle has a power factor of 1; a motor has about 0.8 to 0.95.', 'Given kVA in place of watts, the watts are kVA × 1000 × PF.'],
      inputs: { W: 'watts', V: 'volts', PF: 'powerFactor' },
      results: { I: 'amps' },
      within: 0.0005,
      cases: [{ watts: 3000, volts: 230 }, { watts: 1450, volts: 120, powerFactor: 0.85 }],
      covers: (args) => args.watts !== undefined && args.volts !== undefined,
    },
    {
      title: 'Single-phase AC: watts from amps',
      when: { phase: 'single' },
      lines: ['W = V × I × PF', 'kVA = V × I ÷ 1000'],
      where: { W: 'the real power in watts', kVA: 'the apparent power in kVA', V: 'the voltage in volts', I: 'the current in amps', PF: 'the power factor, from 0 to 1' },
      inputs: { V: 'volts', I: 'amps', PF: 'powerFactor' },
      results: { W: 'watts', kVA: 'kva' },
      within: { W: 0.005, kVA: 0.00005 },
      cases: [{ amps: 13, volts: 230 }, { amps: 15.5, volts: 120, powerFactor: 0.85 }],
      covers: (args) => args.amps !== undefined && args.volts !== undefined,
    },
    {
      title: 'Three-phase AC: amps from watts',
      when: { phase: 'three' },
      lines: ['I = W ÷ (√(3) × V × PF)'],
      where: { I: 'the current in amps', W: 'the real power in watts', V: 'the voltage between two lines, in volts', PF: 'the power factor, from 0 to 1' },
      assumes: ['The three phases carry the same current (a balanced load).'],
      inputs: { W: 'watts', V: 'volts', PF: 'powerFactor' },
      results: { I: 'amps' },
      within: 0.0005,
      cases: [{ watts: 11000, volts: 400, phase: 'three', powerFactor: 0.85 }, { watts: 7500, volts: 480, phase: 'three', powerFactor: 0.9 }],
      covers: (args) => args.watts !== undefined && args.volts !== undefined,
    },
    {
      title: 'Three-phase AC: watts from amps',
      when: { phase: 'three' },
      lines: ['W = √(3) × V × I × PF', 'kVA = √(3) × V × I ÷ 1000'],
      where: { W: 'the real power in watts', kVA: 'the apparent power in kVA', V: 'the voltage between two lines, in volts', I: 'the current in amps', PF: 'the power factor, from 0 to 1' },
      inputs: { V: 'volts', I: 'amps', PF: 'powerFactor' },
      results: { W: 'watts', kVA: 'kva' },
      within: { W: 0.005, kVA: 0.00005 },
      cases: [{ amps: 32, volts: 400, phase: 'three', powerFactor: 0.85 }, { amps: 18.5, volts: 480, phase: 'three', powerFactor: 0.9 }],
      covers: (args) => args.amps !== undefined && args.volts !== undefined,
    },
    {
      title: 'DC: amps from watts',
      when: { phase: 'dc' },
      lines: ['I = W ÷ V'],
      where: { I: 'the current in amps', W: 'the real power in watts', V: 'the voltage in volts' },
      inputs: { W: 'watts', V: 'volts' },
      results: { I: 'amps' },
      within: 0.0005,
      cases: [{ watts: 120, volts: 12, phase: 'dc' }, { watts: 2400, volts: 48, phase: 'dc' }, { watts: 65, volts: 19.5, phase: 'dc' }],
      covers: (args) => args.watts !== undefined && args.volts !== undefined,
    },
    {
      title: 'DC: watts from amps',
      when: { phase: 'dc' },
      lines: ['W = V × I'],
      where: { W: 'the real power in watts', V: 'the voltage in volts', I: 'the current in amps' },
      inputs: { V: 'volts', I: 'amps' },
      results: { W: 'watts' },
      within: 0.005,
      cases: [{ amps: 8.5, volts: 12, phase: 'dc' }, { amps: 42, volts: 48, phase: 'dc' }, { amps: 3.34, volts: 19.5, phase: 'dc' }],
      covers: (args) => args.amps !== undefined && args.volts !== undefined,
    },
  ],
  params: {
    watts: optNum('Real power in watts.'),
    amps: optNum('Current in amps.'),
    volts: optNum('Voltage (line to line for three phase).'),
    kva: optNum('Apparent power in kVA.'),
    phase: { type: 'enum', values: ['single', 'three', 'dc'], default: 'single', description: 'single-phase AC, three-phase AC or DC.', valueLabels: { single: 'Single-phase AC', three: 'Three-phase AC', dc: 'DC' } },
    powerFactor: num('Power factor, 0 to 1 (1 for heaters and kettles; about 0.8 to 0.95 for motors). Ignored for DC.', 1),
  },
  run({ watts, amps, volts, kva, phase, powerFactor }) {
    const dc = phase === 'dc';
    const pf = dc ? 1 : powerFactor;
    need(pf > 0 && pf <= 1, '"powerFactor" must be above 0 and at most 1');
    const k = phase === 'three' ? Math.sqrt(3) : 1;
    const given = [watts, amps, volts, kva].filter((v) => v !== undefined).length;
    need(given === 2, 'Give exactly two of "watts", "amps", "volts" and "kva"');
    for (const [name, x] of Object.entries({ watts, amps, volts, kva })) if (x !== undefined) positive(name, x);
    need(watts === undefined || kva === undefined, 'Watts and kVA together fix only the power factor; give the volts or the amps instead of one of them');
    let va: number; let v: number; let i: number;
    if (volts !== undefined && amps !== undefined) { v = volts; i = amps; va = k * v * i; }
    else {
      va = watts !== undefined ? watts / pf : kva! * 1000;
      if (volts !== undefined) { v = volts; i = va / (k * v); }
      else { i = amps!; v = va / (k * i); }
    }
    const w = va * pf;
    const formula = dc ? 'P = V × I' : phase === 'three' ? 'P = √3 × V × I × PF' : 'P = V × I × PF';
    return out({
      watts: roundTo(w, 2), kilowatts: roundTo(w / 1000, 4), kva: roundTo(va / 1000, 4), amps: roundTo(i, 3), volts: roundTo(v, 2),
      powerFactor: pf, formula, continuousLoadAmps: roundTo(i * 1.25, 2),
      note: 'For a load that runs three hours or more, size the circuit for 125% of its current (as the US NEC asks): the continuousLoadAmps figure.',
    });
  },
};

// ----- fuel economy -----

/** Rounded to a few places, or to three significant digits when that would show 0 (1,000,000 mpg is 0.000235 L/100 km, not 0). */
const places = (x: number, digits: number) => { const r = roundTo(x, digits); return r === 0 && x !== 0 ? Number(x.toPrecision(3)) : r; };

export const fuelEconomy: Engine = {
  id: 'home-fuel-economy',
  formula: [
    {
      title: 'From miles per US gallon',
      when: { from: 'mpg-us' },
      lines: ['L100 = 100 × 3.785411784 ÷ (US × 1.609344)', 'UK = US × 4.54609 ÷ 3.785411784', 'kmL = US × 1.609344 ÷ 3.785411784'],
      where: { L100: 'litres for every 100 kilometres', UK: 'miles for each imperial gallon', kmL: 'kilometres for each litre', US: 'miles for each US gallon' },
      assumes: ['A mile is 1.609344 km, a US gallon 3.785411784 litres and an imperial gallon 4.54609 litres, all exact.', 'Results are rounded to two decimal places, and those for each litre to three.'],
      inputs: { US: 'value' },
      results: { L100: 'litresPer100km', UK: 'mpgUk', kmL: 'kmPerLitre' },
      within: { L100: 0.005, UK: 0.005, kmL: 0.0005 },
      cases: [{ value: 30 }, { value: 42.5 }, { value: 18 }],
    },
    {
      title: 'From miles per imperial gallon',
      when: { from: 'mpg-uk' },
      lines: ['L100 = 100 × 4.54609 ÷ (UK × 1.609344)', 'US = UK × 3.785411784 ÷ 4.54609', 'kmL = UK × 1.609344 ÷ 4.54609'],
      where: { L100: 'litres for every 100 kilometres', US: 'miles for each US gallon', kmL: 'kilometres for each litre', UK: 'miles for each imperial gallon' },
      assumes: ['A mile is 1.609344 km, a US gallon 3.785411784 litres and an imperial gallon 4.54609 litres, all exact.', 'Results are rounded to two decimal places, and those for each litre to three.'],
      inputs: { UK: 'value' },
      results: { L100: 'litresPer100km', US: 'mpgUs', kmL: 'kmPerLitre' },
      within: { L100: 0.005, US: 0.005, kmL: 0.0005 },
      cases: [{ value: 45, from: 'mpg-uk' }, { value: 58.9, from: 'mpg-uk' }, { value: 27, from: 'mpg-uk' }],
    },
    {
      title: 'From litres per 100 km',
      when: { from: 'l-per-100km' },
      lines: ['US = 100 × 3.785411784 ÷ (L100 × 1.609344)', 'UK = 100 × 4.54609 ÷ (L100 × 1.609344)', 'kmL = 100 ÷ L100'],
      where: { US: 'miles for each US gallon', UK: 'miles for each imperial gallon', kmL: 'kilometres for each litre', L100: 'litres for every 100 kilometres' },
      assumes: ['A mile is 1.609344 km, a US gallon 3.785411784 litres and an imperial gallon 4.54609 litres, all exact.', 'Results are rounded to two decimal places, and those for each litre to three.'],
      inputs: { L100: 'value' },
      results: { US: 'mpgUs', UK: 'mpgUk', kmL: 'kmPerLitre' },
      within: { US: 0.005, UK: 0.005, kmL: 0.0005 },
      cases: [{ value: 5, from: 'l-per-100km' }, { value: 7.4, from: 'l-per-100km' }, { value: 11.2, from: 'l-per-100km' }],
    },
    {
      title: 'From kilometres per litre',
      when: { from: 'km-per-l' },
      lines: ['L100 = 100 ÷ kmL', 'US = kmL × 3.785411784 ÷ 1.609344', 'UK = kmL × 4.54609 ÷ 1.609344'],
      where: { L100: 'litres for every 100 kilometres', US: 'miles for each US gallon', UK: 'miles for each imperial gallon', kmL: 'kilometres for each litre' },
      assumes: ['A mile is 1.609344 km, a US gallon 3.785411784 litres and an imperial gallon 4.54609 litres, all exact.', 'Results are rounded to two decimal places, and those for each litre to three.'],
      inputs: { kmL: 'value' },
      results: { L100: 'litresPer100km', US: 'mpgUs', UK: 'mpgUk' },
      within: { L100: 0.005, US: 0.005, UK: 0.005 },
      cases: [{ value: 15, from: 'km-per-l' }, { value: 21.7, from: 'km-per-l' }, { value: 9.5, from: 'km-per-l' }],
    },
    {
      title: 'From miles per litre',
      when: { from: 'mi-per-l' },
      lines: ['L100 = 100 ÷ (miL × 1.609344)', 'US = miL × 3.785411784', 'UK = miL × 4.54609'],
      where: { L100: 'litres for every 100 kilometres', US: 'miles for each US gallon', UK: 'miles for each imperial gallon', miL: 'miles for each litre' },
      assumes: ['A mile is 1.609344 km, a US gallon 3.785411784 litres and an imperial gallon 4.54609 litres, all exact.', 'Results are rounded to two decimal places, and those for each litre to three.'],
      inputs: { miL: 'value' },
      results: { L100: 'litresPer100km', US: 'mpgUs', UK: 'mpgUk' },
      within: { L100: 0.005, US: 0.005, UK: 0.005 },
      cases: [{ value: 9, from: 'mi-per-l' }, { value: 12.4, from: 'mi-per-l' }, { value: 6.5, from: 'mi-per-l' }],
    },
  ],
  params: {
    value: num('The figure you know.'),
    from: { type: 'enum', values: ['mpg-us', 'mpg-uk', 'l-per-100km', 'km-per-l', 'mi-per-l'], default: 'mpg-us', description: 'What "value" measures: miles per US or imperial gallon, litres per 100 km, km per litre or miles per litre.' },
  },
  run({ value, from }) {
    positive('value', value);
    // Everything goes through km per litre.
    const kmPerL = from === 'mpg-us' ? (value * MILE_KM) / US_GAL_L
      : from === 'mpg-uk' ? (value * MILE_KM) / IMP_GAL_L
        : from === 'l-per-100km' ? 100 / value
          : from === 'mi-per-l' ? value * MILE_KM : value;
    return out({
      mpgUs: places((kmPerL * US_GAL_L) / MILE_KM, 2), mpgUk: places((kmPerL * IMP_GAL_L) / MILE_KM, 2),
      litresPer100km: places(100 / kmPerL, 2), kmPerLitre: places(kmPerL, 3), milesPerLitre: places(kmPerL / MILE_KM, 3),
      note: 'A US gallon is 3.785411784 L and an imperial gallon 4.54609 L, so the same car shows about 20% more mpg in the UK. L/100 km goes down as economy improves.',
    });
  },
};
