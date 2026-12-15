// Cars, engines and electric vehicles: tyre sizes, gearing, power and torque,
// displacement, two-stroke mixes, depreciation, EV charging and range, and VINs.
import { parseDecimal, type Engine } from '../../registry.ts';
import { assertFiniteResult, clean, money, need, num, optNum, out, positive, nonNegative, roundTo } from '../calc/util.ts';
import { money as moneyText } from '../money/fixed.ts';

const MM_PER_IN = 25.4;
const KM_PER_MI = 1.609344;

// ---------------------------------------------------------------- tyres

export interface Tyre { label: string; width: number; sidewall: number; rim: number; diameter: number }

/** Read "225/45R17", "P215/65 R15 95H", "LT265/75R16" or a flotation size such as "33x12.50R15". All in mm. */
export function parseTyre(text: string): Tyre {
  const t = text.trim().toUpperCase().replace(/\s+/g, '');
  const metric = /^(?:P|LT|ST|T)?(\d{3})\/(\d{2,3})(?:Z?R|-|D|B)(\d{2}(?:\.\d)?)/.exec(t);
  if (metric) {
    const width = Number(metric[1]), aspect = Number(metric[2]), rim = Number(metric[3]) * MM_PER_IN;
    const sidewall = (width * aspect) / 100;
    return { label: `${metric[1]}/${metric[2]}R${metric[3]}`, width, sidewall, rim, diameter: rim + 2 * sidewall };
  }
  const flotation = /^(\d{2}(?:\.\d+)?)X(\d{1,2}(?:\.\d+)?)(?:Z?R|-)(\d{2}(?:\.\d)?)/.exec(t);
  if (flotation) {
    const diameter = Number(flotation[1]) * MM_PER_IN, width = Number(flotation[2]) * MM_PER_IN, rim = Number(flotation[3]) * MM_PER_IN;
    need(diameter > rim, `"${text}": the overall diameter must be larger than the rim`);
    return { label: `${flotation[1]}x${flotation[2]}R${flotation[3]}`, width, sidewall: (diameter - rim) / 2, rim, diameter };
  }
  need(false, `"${text}" is not a tyre size; write it like 225/45R17 (width/profile R rim) or 33x12.50R15`);
  throw new Error('unreachable');
}

const mm = (x: number) => `${roundTo(x, 1)} mm (${roundTo(x / MM_PER_IN, 2)} in)`;

function describeTyre(t: Tyre) {
  const circumference = Math.PI * t.diameter;
  return {
    width: mm(t.width), sidewall: mm(t.sidewall), rim: mm(t.rim), diameter: mm(t.diameter),
    circumference: mm(circumference),
    revsPerKm: roundTo(1e6 / circumference, 1), revsPerMile: roundTo((KM_PER_MI * 1e6) / circumference, 1),
  };
}

export const tyreSize: Engine = {
  id: 'car-tyre-size',
  params: {
    size: { type: 'string', required: true, description: 'Tyre size as printed on the sidewall, such as 225/45R17, or a flotation size such as 33x12.50R15.' },
    compare: { type: 'string', default: '', description: 'A second size to compare with, such as 235/40R18. Empty for one tyre.' },
  },
  run({ size, compare }) {
    const a = parseTyre(size);
    if (compare.trim() === '') return out({ size: a.label, ...describeTyre(a) });
    const b = parseTyre(compare);
    const ratio = b.diameter / a.diameter;
    const diff = (ratio - 1) * 100;
    const [da, db] = [describeTyre(a), describeTyre(b)];
    const result = out({
      [a.label]: da, [b.label]: db,
      diameterDifference: `${diff >= 0 ? '+' : ''}${roundTo(diff, 2)}% (${roundTo(b.diameter - a.diameter, 1)} mm)`,
      speedometer: `when it shows 100, you are doing ${roundTo(100 * ratio, 1)}`,
      advice: Math.abs(diff) <= 3 ? 'within 3%: the usual rule of thumb for a safe swap' : 'more than 3% apart: speedometer, ABS and clearance may be affected',
    });
    // The text sets the two tyres side by side, one measure a line ("diameter: 634.3 mm → 645.2
    // mm"); the data keeps an object per size.
    const rows = (Object.keys(da) as (keyof typeof da)[]).map((key) => `${key}: ${da[key]} → ${db[key]}`);
    const rest = result.text.split('\n').filter((line) => !line.startsWith(`${a.label}: `) && !line.startsWith(`${b.label}: `));
    return { ...result, text: [`${a.label} → ${b.label}`, ...rows, ...rest].join('\n') };
  },
};

// ---------------------------------------------------------------- gearing

export const gearRatio: Engine = {
  id: 'car-gear-ratio',
  params: {
    gears: { type: 'string', required: true, description: 'Gear ratios, separated by commas, such as 3.36, 2.09, 1.47, 1.10, 0.87. One ratio is fine.' },
    finalDrive: num('Final drive (differential) ratio, such as 3.94.'),
    tyre: { type: 'string', required: true, description: 'Tyre size such as 205/55R16, or the tyre\'s overall diameter in mm such as 632 (or in inches as "26 in").' },
    rpm: num('Engine speed in revolutions per minute.', 3000),
  },
  run({ gears, finalDrive, tyre, rpm }) {
    positive('finalDrive', finalDrive);
    positive('rpm', rpm);
    const ratios = String(gears).split(/[\s,;]+/).filter(Boolean).map((g) => {
      const n = parseDecimal(g);
      need(n !== undefined && n > 0, `"${g}" is not a gear ratio; use numbers such as 3.36`);
      return n;
    });
    need(ratios.length > 0 && ratios.length <= 12, 'Give from 1 to 12 gear ratios');
    // A bare number is a diameter in mm, or in inches with "in" or a quote mark ("26 in"). Car and
    // bike tyres are 300 to 1,500 mm across; a bare 26 is refused with its size in mm, never read
    // as 26 mm.
    const plain = /^(\d+(?:\.\d+)?)\s*(mm|in|inch|inches|")?$/i.exec(tyre.trim());
    const diameter = plain ? Number(plain[1]) * (plain[2] && plain[2].toLowerCase() !== 'mm' ? MM_PER_IN : 1) : parseTyre(tyre).diameter;
    need(Number.isFinite(diameter) && diameter > 0, `"tyre" must be a size such as 205/55R16 or a diameter in mm`);
    if (plain) {
      const hint = !plain[2] && diameter >= 10 && diameter <= 60
        ? `if you meant ${plain[1]} inches, write "${plain[1]} in" or ${roundTo(diameter * MM_PER_IN, 1)} (mm)`
        : 'give the overall diameter in mm such as 632 (a 26-inch wheel is about 660 mm)';
      need(diameter >= 300 && diameter <= 1500, `A tyre ${roundTo(diameter, 1)} mm across is outside the 300 to 1,500 mm of car and bike tyres; ${hint}, or a size such as 205/55R16`);
    }
    const circumferenceM = (Math.PI * diameter) / 1000;
    const rows = ratios.map((ratio, i) => {
      const kmh = (rpm / (ratio * finalDrive)) * circumferenceM * 60 / 1000;
      const rpmAt100 = (100 * 1000 / 60 / circumferenceM) * ratio * finalDrive;
      return { gear: i + 1, ratio, overall: clean(ratio * finalDrive), kmh: roundTo(kmh, 1), mph: roundTo(kmh / KM_PER_MI, 1), rpmAt100kmh: Math.round(rpmAt100) };
    });
    const text = [`at ${rpm} rpm with a ${roundTo(diameter, 1)} mm tyre and ${finalDrive} final drive:`,
      ...rows.map((r) => `gear ${r.gear} (${r.ratio} × ${finalDrive} = ${r.overall}): ${r.kmh} km/h, ${r.mph} mph; ${r.rpmAt100kmh} rpm at 100 km/h`)].join('\n');
    assertFiniteResult({ text, rows });
    return { text, data: { tyreDiameterMm: roundTo(diameter, 1), gears: rows } };
  },
};

// ---------------------------------------------------------------- power and torque

const NM_PER_LBFT = 1.3558179483314004;
const W_PER_HP = 745.69987158227022;
const W_PER_PS = 735.49875;

export const horsepowerTorque: Engine = {
  id: 'car-power-torque',
  params: {
    power: optNum('Power, in powerUnit.'),
    powerUnit: { type: 'enum', values: ['hp', 'kW', 'PS'], default: 'hp', description: 'hp: mechanical horsepower (550 ft·lbf/s); kW; PS: metric horsepower.' },
    torque: optNum('Torque, in torqueUnit.'),
    torqueUnit: { type: 'enum', values: ['lb-ft', 'Nm'], default: 'lb-ft', description: 'Unit of the torque.' },
    rpm: optNum('Engine speed in revolutions per minute.'),
  },
  run({ power, powerUnit, torque, torqueUnit, rpm }) {
    const given = [power, torque, rpm].filter((x) => x !== undefined).length;
    need(given === 2, 'Give exactly two of power, torque and rpm');
    const toW = { hp: W_PER_HP, kW: 1000, PS: W_PER_PS }[powerUnit as 'hp' | 'kW' | 'PS'];
    const toNm = torqueUnit === 'Nm' ? 1 : NM_PER_LBFT;
    let watts = power === undefined ? undefined : power * toW;
    let nm = torque === undefined ? undefined : torque * toNm;
    let r = rpm;
    for (const [name, v] of [['power', watts], ['torque', nm], ['rpm', r]] as const) if (v !== undefined) positive(name, v);
    const omega = (x: number) => (x * 2 * Math.PI) / 60;
    if (watts === undefined) watts = nm! * omega(r!);
    else if (nm === undefined) nm = watts / omega(r!);
    else r = (watts / nm) * 60 / (2 * Math.PI);
    return out({
      power: `${roundTo(watts / W_PER_HP, 2)} hp, ${roundTo(watts / 1000, 2)} kW, ${roundTo(watts / W_PER_PS, 2)} PS`,
      torque: `${roundTo(nm! / NM_PER_LBFT, 2)} lb-ft, ${roundTo(nm!, 2)} Nm`,
      rpm: roundTo(r!, 1),
      formula: 'hp = lb-ft × rpm / 5252; kW = Nm × rpm / 9549',
    });
  },
};

// ---------------------------------------------------------------- displacement

export const engineDisplacement: Engine = {
  id: 'car-displacement',
  params: {
    bore: num('Cylinder bore (diameter).'),
    stroke: num('Piston stroke.'),
    cylinders: num('Number of cylinders.', 4),
    unit: { type: 'enum', values: ['mm', 'in'], default: 'mm', description: 'Unit of bore and stroke.' },
  },
  run({ bore, stroke, cylinders, unit }) {
    positive('bore', bore);
    positive('stroke', stroke);
    need(Number.isInteger(cylinders) && cylinders >= 1 && cylinders <= 32, '"cylinders" must be a whole number from 1 to 32');
    const toCm = unit === 'mm' ? 0.1 : 2.54;
    const b = bore * toCm, s = stroke * toCm;
    const perCylinder = (Math.PI / 4) * b * b * s;
    const cc = perCylinder * cylinders;
    return out({
      displacement: `${roundTo(cc, 1)} cc`, litres: `${roundTo(cc / 1000, 2)} L`, cubicInches: `${roundTo(cc / 16.387064, 1)} cu in`,
      perCylinder: `${roundTo(perCylinder, 1)} cc`,
      boreStrokeRatio: `${roundTo(bore / stroke, 3)} (${bore > stroke ? 'oversquare' : bore < stroke ? 'undersquare' : 'square'})`,
      formula: 'π / 4 × bore² × stroke × cylinders',
    });
  },
};

// ---------------------------------------------------------------- two-stroke mix

const FUEL_ML: Record<string, number> = { L: 1000, mL: 1, 'US gal': 3785.411784, 'UK gal': 4546.09 };

export const twoStrokeMix: Engine = {
  id: 'car-two-stroke-mix',
  params: {
    ratio: num('Petrol-to-oil ratio, the first number of 50:1.', 50),
    fuel: num('Amount of petrol.', 5),
    fuelUnit: { type: 'enum', values: Object.keys(FUEL_ML), default: 'L', description: 'Unit of the petrol amount.' },
  },
  run({ ratio, fuel, fuelUnit }) {
    positive('ratio', ratio);
    positive('fuel', fuel);
    const fuelMl = fuel * FUEL_ML[fuelUnit]!;
    const oil = fuelMl / ratio;
    return out({
      oil: `${roundTo(oil, 1)} mL`,
      oilUsFlOz: `${roundTo(oil / 29.5735295625, 2)} US fl oz`,
      oilUkFlOz: `${roundTo(oil / 28.4130625, 2)} UK fl oz`,
      mix: `${ratio}:1 is ${clean(fuel)} ${fuelUnit} of petrol plus ${roundTo(oil, 1)} mL of two-stroke oil`,
      oilPercent: `${roundTo(100 / (ratio + 1), 2)}% of the mix`,
    });
  },
};

// ---------------------------------------------------------------- depreciation

export const carDepreciation: Engine = {
  id: 'car-depreciation',
  params: {
    price: num('Price paid for the car.'),
    years: num('Years to look ahead, 1 to 30.', 5),
    firstYearPercent: num('Value lost in the first year, in percent. New cars commonly lose about 15 to 25%.', 20),
    yearlyPercent: num('Value lost each later year, in percent of what is left. About 10 to 15% is common.', 15),
  },
  run({ price, years, firstYearPercent, yearlyPercent }) {
    positive('price', price);
    need(price <= 1e12, '"price" must be at most 1,000,000,000,000');
    need(Number.isInteger(years) && years >= 1 && years <= 30, '"years" must be a whole number from 1 to 30');
    for (const [name, v] of [['firstYearPercent', firstYearPercent], ['yearlyPercent', yearlyPercent]] as const) need(v >= 0 && v < 100, `"${name}" must be from 0 to under 100`);
    let value = price;
    const schedule: { year: number; value: number; lost: number }[] = [];
    for (let year = 1; year <= years; year++) {
      const rate = (year === 1 ? firstYearPercent : yearlyPercent) / 100;
      const lost = value * rate;
      value -= lost;
      schedule.push({ year, value: money(value), lost: money(lost) });
    }
    const total = price - value;
    // The text reads as money (12,528.15); the data keeps plain numbers.
    const show = (x: number) => moneyText(BigInt(Math.round(money(x) * 100)));
    const text = [
      `value after ${years} year${years === 1 ? '' : 's'}: ${show(value)}`,
      `total depreciation: ${show(total)} (${roundTo((total / price) * 100, 1)}%)`,
      ...schedule.map((s) => `year ${s.year}: worth ${show(s.value)}, lost ${show(s.lost)}`),
      'These are estimates from the rates given; real values depend on make, mileage and condition.',
    ].join('\n');
    return { text, data: { value: money(value), depreciation: money(total), percentLost: roundTo((total / price) * 100, 1), schedule } };
  },
};

// ---------------------------------------------------------------- electric vehicles

export const evChargingCost: Engine = {
  id: 'ev-charging-cost',
  params: {
    battery: num('Usable battery capacity in kWh.'),
    from: num('Charge at the start, in percent.', 20),
    to: num('Charge to stop at, in percent.', 80),
    power: num('Charger power in kW (7 for a home wallbox, 50 to 350 for rapid chargers).', 7),
    price: num('Electricity price per kWh.', 0.3),
    efficiency: num('Charging efficiency in percent: the share of the energy drawn that reaches the battery.', 90),
    consumption: optNum('Optional: the car\'s use in kWh per 100 km, to show the range added.'),
  },
  run({ battery, from, to, power, price, efficiency, consumption }) {
    positive('battery', battery);
    positive('power', power);
    nonNegative('price', price);
    need(from >= 0 && to <= 100 && from < to, '"from" and "to" must be percentages with from below to');
    need(efficiency > 0 && efficiency <= 100, '"efficiency" must be above 0 and at most 100');
    const stored = (battery * (to - from)) / 100;
    const drawn = stored / (efficiency / 100);
    const hours = drawn / power;
    const minutes = Math.round(hours * 60);
    const result = out({
      cost: money(drawn * price),
      energyAdded: `${roundTo(stored, 2)} kWh into the battery`,
      energyDrawn: `${roundTo(drawn, 2)} kWh from the charger`,
      time: `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min at a steady ${clean(power)} kW`,
      rangeAdded: consumption === undefined ? undefined : `${roundTo((stored / consumption) * 100, 0)} km (${roundTo((stored / consumption) * 100 / KM_PER_MI, 0)} mi)`,
      note: 'Rapid chargers slow down above about 80%, so real times from there are longer.',
    });
    // The text reads as money (1,234.50); the data keeps the plain number.
    result.text = result.text.replace(/^cost: .*/m, `cost: ${moneyText(BigInt(Math.round(money(drawn * price) * 100)))}`);
    return result;
  },
};

export const evRange: Engine = {
  id: 'ev-range',
  params: {
    battery: num('Usable battery capacity in kWh.'),
    charge: num('Charge now, in percent.', 100),
    consumption: num('Energy use, in consumptionUnit. Cold weather and motorway speeds raise it.'),
    consumptionUnit: { type: 'enum', values: ['kWh/100km', 'Wh/km', 'mi/kWh', 'kWh/100mi'], default: 'kWh/100km', description: 'Unit of the energy use.' },
    trip: optNum('Optional trip length, in tripUnit, to check whether you will make it.'),
    tripUnit: { type: 'enum', values: ['km', 'mi'], default: 'km', description: 'Unit of the trip length.' },
    reserve: num('Charge to keep in hand on arrival, in percent.', 10),
  },
  run({ battery, charge, consumption, consumptionUnit, trip, tripUnit, reserve }) {
    positive('battery', battery);
    positive('consumption', consumption);
    need(charge > 0 && charge <= 100, '"charge" must be above 0 and at most 100');
    need(reserve >= 0 && reserve < 100, '"reserve" must be from 0 to under 100');
    const kwhPerKm = { 'kWh/100km': consumption / 100, 'Wh/km': consumption / 1000, 'mi/kWh': 1 / (consumption * KM_PER_MI), 'kWh/100mi': consumption / 100 / KM_PER_MI }[consumptionUnit as 'Wh/km']!;
    // From an e-bike (about 1 kWh/100km) to a loaded truck (about 150): anything far outside is a typing slip.
    need(kwhPerKm * 100 >= 0.1 && kwhPerKm * 100 <= 1000, `"consumption" works out to ${clean(kwhPerKm * 100)} kWh/100km; give a value between 0.1 and 1000 kWh/100km (check consumptionUnit)`);
    const available = (battery * charge) / 100;
    const range = available / kwhPerKm;
    const usable = Math.max(0, (battery * (charge - reserve)) / 100) / kwhPerKm;
    const record: Record<string, unknown> = {
      range: `${roundTo(range, 1)} km (${roundTo(range / KM_PER_MI, 1)} mi) to empty`,
      rangeKeepingReserve: `${roundTo(usable, 1)} km (${roundTo(usable / KM_PER_MI, 1)} mi) keeping ${clean(reserve)}%`,
      efficiency: `${roundTo(kwhPerKm * 100, 2)} kWh/100km, ${roundTo(1 / (kwhPerKm * KM_PER_MI), 2)} mi/kWh`,
    };
    if (trip !== undefined) {
      positive('trip', trip);
      const km = tripUnit === 'mi' ? trip * KM_PER_MI : trip;
      const needed = km * kwhPerKm;
      const arrival = ((available - needed) / battery) * 100;
      record.energyNeeded = `${roundTo(needed, 2)} kWh`;
      record.arrivalCharge = `${roundTo(arrival, 1)}%`;
      // A trip the charge can't cover is said in words: a negative charge on arrival means nothing to a driver.
      if (arrival < 0) {
        const shortKm = (needed - available) / kwhPerKm;
        record.shortBy = `${roundTo(shortKm, 1)} km (${roundTo(shortKm / KM_PER_MI, 1)} mi): the charge runs out before the end`;
      }
      record.verdict = arrival >= reserve ? `yes: you arrive with ${roundTo(arrival, 1)}%` : arrival >= 0 ? `only just: you arrive below your ${clean(reserve)}% reserve` : `no: you need to charge about ${roundTo(-arrival + reserve, 0)} more percentage points on the way`;
    }
    return out(record, record.shortBy ? { arrivalCharge: null, shortBy: 'short by' } : {});
  },
};

// ---------------------------------------------------------------- VIN

const VIN_VALUES: Record<string, number> = {};
'0123456789'.split('').forEach((c, i) => { VIN_VALUES[c] = i; });
// Letters take the values of ISO 3779 / 49 CFR 565 (I, O and Q are not allowed).
for (const [, c, v] of 'A1B2C3D4E5F6G7H8J1K2L3M4N5P7R9S2T3U4V5W6X7Y8Z9'.matchAll(/([A-Z])(\d)/g)) VIN_VALUES[c!] = Number(v);
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];
const YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789';

/** The check digit (position 9) the other 16 characters call for: 0-9 or X. */
export function vinCheckDigit(vin: string): string {
  const sum = [...vin].reduce((total, c, i) => total + (VIN_VALUES[c] ?? 0) * WEIGHTS[i]!, 0);
  const r = sum % 11;
  return r === 10 ? 'X' : String(r);
}

/** Region of manufacture from the first character, as ISO 3780 allocates them. */
function region(c: string): string {
  if (/[A-H]/.test(c)) return 'Africa';
  if (/[J-R]/.test(c)) return 'Asia';
  if (/[S-Z]/.test(c)) return 'Europe';
  if (/[1-5]/.test(c)) return 'North America';
  if (/[67]/.test(c)) return 'Oceania';
  return 'South America';
}

// A few well-known country prefixes; most of the world shares these.
const COUNTRY_PREFIX: [RegExp, string][] = [
  [/^[145]/, 'United States'], [/^2/, 'Canada'], [/^3[A-W]/, 'Mexico'], [/^J/, 'Japan'], [/^K[L-R]/, 'South Korea'], [/^L/, 'China'],
  [/^MA|^MB|^MC|^MD|^ME/, 'India'], [/^S[A-M]/, 'United Kingdom'], [/^V[F-R]/, 'France'], [/^V[S-W]/, 'Spain'], [/^W/, 'Germany'],
  [/^Y[S-W]/, 'Sweden'], [/^Z[A-R]/, 'Italy'], [/^9[A-E]|^93|^94|^95/, 'Brazil'], [/^6[A-W]/, 'Australia'], [/^T[J-P]/, 'Czechia'],
  [/^U[U-Z]/, 'Romania'], [/^NM|^NN|^NP|^NR|^NS|^NT/, 'Turkey'],
];

// World manufacturer identifiers (first three characters) of some common makes.
const MAKERS: Record<string, string> = {
  '1FA': 'Ford', '1FT': 'Ford (truck)', '1FM': 'Ford (MPV)', '1G1': 'Chevrolet', '1GC': 'Chevrolet (truck)', '1GN': 'Chevrolet (MPV)', '1G6': 'Cadillac', '1GT': 'GMC (truck)',
  '1HG': 'Honda (USA)', '1J4': 'Jeep', '1C4': 'Chrysler / Jeep / Dodge', '1C6': 'Ram', '1N4': 'Nissan (USA)', '1VW': 'Volkswagen (USA)', '2HG': 'Honda (Canada)', '2T1': 'Toyota (Canada)',
  '3FA': 'Ford (Mexico)', '3VW': 'Volkswagen (Mexico)', '4T1': 'Toyota (USA)', '4S3': 'Subaru (USA)', '5YJ': 'Tesla', '7SA': 'Tesla', '5UX': 'BMW (USA)', '5NP': 'Hyundai (USA)',
  'JHM': 'Honda', 'JN1': 'Nissan', 'JT2': 'Toyota', 'JTD': 'Toyota', 'JM1': 'Mazda', 'JF1': 'Subaru', 'JS2': 'Suzuki', 'KMH': 'Hyundai', 'KNA': 'Kia', 'KND': 'Kia',
  'SAJ': 'Jaguar', 'SAL': 'Land Rover', 'SCC': 'Lotus', 'SCF': 'Aston Martin', 'SFD': 'Alexander Dennis', 'VF1': 'Renault', 'VF3': 'Peugeot', 'VF7': 'Citroën', 'VSS': 'SEAT',
  'WAU': 'Audi', 'WBA': 'BMW', 'WBS': 'BMW M', 'WDB': 'Mercedes-Benz', 'WDD': 'Mercedes-Benz', 'W1K': 'Mercedes-Benz', 'WP0': 'Porsche', 'WVW': 'Volkswagen', 'WV1': 'Volkswagen (commercial)', 'WF0': 'Ford (Germany)', 'W0L': 'Opel / Vauxhall',
  'YV1': 'Volvo', 'YS3': 'Saab', 'ZFA': 'Fiat', 'ZAR': 'Alfa Romeo', 'ZFF': 'Ferrari', 'ZHW': 'Lamborghini', 'TMB': 'Škoda', 'LRW': 'Tesla (China)', 'MAT': 'Tata', 'MA3': 'Suzuki (India)',
};

export const vinCheck: Engine = {
  id: 'vin-check',
  params: { vin: { type: 'string', required: true, description: 'A 17-character vehicle identification number.' } },
  run({ vin }) {
    const v = String(vin).trim().toUpperCase().replace(/[\s-]/g, '');
    need(v.length === 17, `A VIN has 17 characters; this one has ${v.length}`);
    const bad = [...v].find((c) => !(c in VIN_VALUES));
    need(bad === undefined, `"${bad}" cannot appear in a VIN${bad && 'IOQ'.includes(bad) ? ' (I, O and Q are never used, to avoid confusion with 1 and 0)' : ''}`);
    const expected = vinCheckDigit(v);
    const ok = v[8] === expected;
    const yearCode = v[9]!;
    const yi = YEAR_CODES.indexOf(yearCode);
    // In North America a letter in position 7 marks 2010 or later; a digit marks 1980 to 2009.
    const years = yi < 0 ? [] : [1980 + yi, 2010 + yi, 2040 + yi].filter((y) => y <= 2039);
    const northAmerican = /^[1-5]/.test(v);
    const likely = northAmerican && years.length === 2 ? (/[A-Z]/.test(v[6]!) ? years[1] : years[0]) : undefined;
    const wmi = v.slice(0, 3);
    const country = COUNTRY_PREFIX.find(([re]) => re.test(v))?.[1];
    return out({
      vin: v,
      checkDigit: ok ? `${v[8]}: correct` : `${v[8]}: wrong, the other characters call for ${expected}`,
      valid: ok ? 'yes (the check digit matches; required in North America, optional elsewhere)' : 'no, unless the car was built outside North America, where the check digit is optional',
      wmi: `${wmi}${MAKERS[wmi] ? ` (${MAKERS[wmi]})` : ''}`,
      region: region(v[0]!),
      country,
      modelYear: yi < 0 ? `"${yearCode}" is not a model-year code` : likely ? String(likely) : years.join(' or '),
      vehicleDescriptor: v.slice(3, 8),
      plant: v[10],
      serial: v.slice(11),
    });
  },
};
