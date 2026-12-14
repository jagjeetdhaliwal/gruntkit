// Around the house: air-conditioner sizing, pool and tank volumes, solar panels, TV size and
// viewing distance, splitting rent between rooms, watts, amps and kVA, and fuel economy.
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
  params: {
    shape: { type: 'enum', values: ['rectangle', 'round', 'oval'], default: 'rectangle', description: 'rectangle: length × width; round: diameter in "length"; oval: the two full axes in "length" and "width".' },
    unit: { type: 'enum', values: ['m', 'ft', 'cm', 'in'], default: 'm', description: 'Unit of every size: m or ft for pools, cm or in for aquariums.' },
    length: num('Length, or diameter for a round pool.'),
    width: optNum('Width (not needed for round).'),
    depth: num('Water depth; for a sloping pool, the shallow end.'),
    deepEnd: optNum('Depth at the deep end, if it slopes; the average of the two is used.'),
    raiseChlorinePpm: optNum('Raise free chlorine by this many ppm (mg/L), to get a dose.'),
    product: { type: 'enum', values: Object.keys(CHLORINE), default: 'liquid-12.5', description: 'Chlorine product for the dose.' },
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
  params: {
    watts: optNum('Real power in watts.'),
    amps: optNum('Current in amps.'),
    volts: optNum('Voltage (line to line for three phase).'),
    kva: optNum('Apparent power in kVA.'),
    phase: { type: 'enum', values: ['single', 'three', 'dc'], default: 'single', description: 'single-phase AC, three-phase AC or DC.' },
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
