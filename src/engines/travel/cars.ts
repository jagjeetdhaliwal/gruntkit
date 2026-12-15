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
  formula: {
    title: 'One gear, with the tyre diameter in millimetres',
    lines: ['kmh = rpm × 60 × π × D ÷ (g × F × 1000000)', 'mph = kmh ÷ 1.609344', 'revs = 100 × g × F × 1000000 ÷ (60 × π × D)'],
    where: {
      kmh: 'the road speed in km/h', mph: 'the road speed in miles an hour', revs: 'the engine speed at 100 km/h, in revolutions a minute',
      rpm: 'the engine speed in revolutions a minute', D: 'the overall diameter of the tyre in millimetres', g: 'the ratio of the gear', F: 'the final drive ratio',
    },
    assumes: [
      'Every gear in the list is worked out the same way.',
      'A tyre written as 205/55R16 is 16 × 25.4 + 2 × 205 × 55 ÷ 100 = 631.9 mm across.',
      'The speeds are rounded to one decimal place and the engine speed to a whole number.',
    ],
    inputs: { rpm: 'rpm', D: 'tyre', g: 'gears', F: 'finalDrive' },
    results: { kmh: 'gears.0.kmh', mph: 'gears.0.mph', revs: 'gears.0.rpmAt100kmh' },
    within: { kmh: 0.05, mph: 0.05, revs: 0.5 },
    cases: [{ gears: '0.87', finalDrive: 3.94, tyre: '632', rpm: 3000 }, { gears: '3.36', finalDrive: 3.94, tyre: '632', rpm: 4500 }, { gears: '1.1', finalDrive: 4.1, tyre: '668.5', rpm: 2200 }],
    covers: (args) => /^\d+(\.\d+)?$/.test(String(args.gears).trim()) && /^\d+(\.\d+)?$/.test(String(args.tyre).trim()),
  },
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
  formula: [
    {
      title: 'Engine speed, from horsepower and pound-feet',
      when: { powerUnit: 'hp', torqueUnit: 'lb-ft' },
      lines: ['rpm = P × 33000 ÷ (2 × π × T)'],
      where: { rpm: 'the engine speed in revolutions a minute', P: 'the power in mechanical horsepower', T: 'the torque in pound-feet' },
      assumes: ['A mechanical horsepower is 33,000 foot-pounds a minute, which gives the usual hp = lb-ft × rpm ÷ 5252.', 'The same relation gives the power from the torque and the engine speed, and the torque from the other two.'],
      inputs: { P: 'power', T: 'torque' },
      results: { rpm: 'rpm' },
      within: 0.05,
      cases: [{ power: 300, torque: 300 }, { power: 187, torque: 221 }, { power: 450, torque: 410.5 }],
      covers: (args) => args.rpm === undefined,
    },
    {
      title: 'Engine speed, from kilowatts and newton metres',
      when: { powerUnit: 'kW', torqueUnit: 'Nm' },
      lines: ['rpm = P × 60000 ÷ (2 × π × T)'],
      where: { rpm: 'the engine speed in revolutions a minute', P: 'the power in kilowatts', T: 'the torque in newton metres' },
      assumes: ['A kilowatt is 60,000 newton metres a minute, which gives the usual kW = Nm × rpm ÷ 9549.', 'The same relation gives the power from the torque and the engine speed, and the torque from the other two.'],
      inputs: { P: 'power', T: 'torque' },
      results: { rpm: 'rpm' },
      within: 0.05,
      cases: [{ power: 100, powerUnit: 'kW', torque: 240, torqueUnit: 'Nm' }, { power: 147, powerUnit: 'kW', torque: 320, torqueUnit: 'Nm' }, { power: 66.5, powerUnit: 'kW', torque: 152, torqueUnit: 'Nm' }],
      covers: (args) => args.rpm === undefined,
    },
  ],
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
  formula: [
    {
      title: 'Bore and stroke in millimetres',
      when: { unit: 'mm' },
      lines: ['cc = each × n', 'each = π ÷ 4 × (B ÷ 10)² × (S ÷ 10)', 'litres = cc ÷ 1000', 'cubic = cc ÷ 16.387064', 'ratio = B ÷ S'],
      where: { cc: 'the displacement in cubic centimetres', each: 'the volume one cylinder sweeps, in cubic centimetres', litres: 'the displacement in litres', cubic: 'the displacement in cubic inches', ratio: 'the bore for each unit of stroke: above 1 is oversquare', B: 'the bore in millimetres', S: 'the stroke in millimetres', n: 'the number of cylinders' },
      assumes: ['A cubic inch is 16.387064 cc.', 'The cubic centimetres and cubic inches are rounded to one decimal place and the litres to two.'],
      inputs: { B: 'bore', S: 'stroke', n: 'cylinders' },
      results: { cc: 'displacement', each: 'perCylinder', litres: 'litres', cubic: 'cubicInches', ratio: 'boreStrokeRatio' },
      within: { cc: 0.05, each: 0.05, litres: 0.005, cubic: 0.05, ratio: 0.0005 },
      cases: [{ bore: 86, stroke: 86, cylinders: 4 }, { bore: 92.5, stroke: 79.4, cylinders: 6 }, { bore: 72, stroke: 81.8, cylinders: 3 }],
    },
    {
      title: 'Bore and stroke in inches',
      when: { unit: 'in' },
      lines: ['cc = each × n', 'each = π ÷ 4 × (B × 2.54)² × (S × 2.54)', 'litres = cc ÷ 1000', 'cubic = cc ÷ 16.387064', 'ratio = B ÷ S'],
      where: { cc: 'the displacement in cubic centimetres', each: 'the volume one cylinder sweeps, in cubic centimetres', litres: 'the displacement in litres', cubic: 'the displacement in cubic inches', ratio: 'the bore for each unit of stroke: above 1 is oversquare', B: 'the bore in inches', S: 'the stroke in inches', n: 'the number of cylinders' },
      assumes: ['An inch is 2.54 cm and a cubic inch 16.387064 cc.', 'The cubic centimetres and cubic inches are rounded to one decimal place and the litres to two.'],
      inputs: { B: 'bore', S: 'stroke', n: 'cylinders' },
      results: { cc: 'displacement', each: 'perCylinder', litres: 'litres', cubic: 'cubicInches', ratio: 'boreStrokeRatio' },
      within: { cc: 0.05, each: 0.05, litres: 0.005, cubic: 0.05, ratio: 0.0005 },
      cases: [{ bore: 4, stroke: 3.48, cylinders: 8, unit: 'in' }, { bore: 3.5, stroke: 3.1, cylinders: 6, unit: 'in' }, { bore: 2.9, stroke: 3.3, cylinders: 2, unit: 'in' }],
    },
  ],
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
  formula: {
    lines: ['oil = fuel × 1000 ÷ r', 'US = oil ÷ 29.5735295625', 'UK = oil ÷ 28.4130625'],
    where: {
      oil: 'the two-stroke oil in millilitres', US: 'the oil in US fluid ounces', UK: 'the oil in UK fluid ounces', fuel: 'the petrol in litres',
      r: 'the parts of petrol for each part of oil: the 50 of 50:1',
    },
    assumes: [
      `Petrol in another unit is turned into millilitres first: ${Object.entries(FUEL_ML).filter(([unit]) => unit.includes('gal')).map(([unit, ml]) => `a ${unit.replace('gal', 'gallon')} is ${ml} mL`).join(' and ')}.`,
      'The oil is rounded to a tenth of a millilitre, and to two decimal places in fluid ounces.',
    ],
    inputs: { fuel: 'fuel', r: 'ratio' },
    results: { oil: 'oil', US: 'oilUsFlOz', UK: 'oilUkFlOz' },
    within: { oil: 0.05, US: 0.005, UK: 0.005 },
    cases: [{ ratio: 50, fuel: 5 }, { ratio: 40, fuel: 2.5 }, { ratio: 32, fuel: 1.75 }],
    covers: (args) => args.fuelUnit === 'L',
  },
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
  formula: {
    lines: ['value = price × (1 − f ÷ 100) × (1 − y ÷ 100)^(n − 1)', 'lost = price − value', 'percent = lost ÷ price × 100'],
    where: {
      value: 'what the car is worth at the end', lost: 'the value lost', percent: 'the value lost as a percentage of the price', price: 'the price paid',
      f: 'the value lost in the first year, in percent', y: 'the value lost in each later year, in percent of what is left', n: 'the number of years',
    },
    assumes: ['The car loses the same share of what it is worth in every year after the first.', 'Money is rounded to two decimal places and the percentage to one.'],
    inputs: { price: 'price', f: 'firstYearPercent', y: 'yearlyPercent', n: 'years' },
    results: { value: 'value', lost: 'depreciation', percent: 'percentLost' },
    within: { value: 0.005, lost: 0.005, percent: 0.05 },
    cases: [{ price: 30000, years: 5 }, { price: 18500, years: 3, firstYearPercent: 18, yearlyPercent: 12 }, { price: 42750, years: 8, firstYearPercent: 22.5, yearlyPercent: 13.5 }],
  },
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
  formula: {
    lines: ['cost = drawn × price', 'drawn = stored ÷ (e ÷ 100)', 'stored = B × (to − from) ÷ 100'],
    where: {
      cost: 'the cost of the charge', drawn: 'the energy taken from the charger, in kWh', stored: 'the energy that reaches the battery, in kWh', price: 'the price of a kWh',
      e: 'the charging efficiency in percent', B: 'the usable battery capacity in kWh', from: 'the charge at the start, in percent', to: 'the charge to stop at, in percent',
    },
    assumes: ['The time is the energy drawn divided by the power of the charger, taken as steady.', 'The cost is rounded to two decimal places.'],
    inputs: { price: 'price', e: 'efficiency', B: 'battery', from: 'from', to: 'to' },
    results: { cost: 'cost' },
    within: 0.005,
    cases: [{ battery: 60, from: 20, to: 80, power: 7, price: 0.3 }, { battery: 77, from: 10, to: 90, power: 11, price: 0.285, efficiency: 88 }, { battery: 40, from: 35, to: 100, power: 50, price: 0.69, efficiency: 93.5 }],
  },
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
  formula: {
    title: 'Charge left after a trip',
    lines: ['arrival = (B × charge ÷ 100 − needed) ÷ B × 100', 'needed = trip × c ÷ 100'],
    where: {
      arrival: 'the charge on arrival, in percent', needed: 'the energy the trip takes, in kWh', B: 'the usable battery capacity in kWh', charge: 'the charge now, in percent',
      trip: 'the length of the trip in kilometres', c: 'the energy use in kWh for each 100 km',
    },
    assumes: [
      'The car uses the same energy for every kilometre of the trip.',
      'Miles are turned into kilometres first, and another unit of energy use into kWh for each 100 km: a mile is 1.609344 km.',
      'The energy is rounded to two decimal places and the charge to one.',
    ],
    inputs: { B: 'battery', charge: 'charge', trip: 'trip', c: 'consumption' },
    results: { arrival: 'arrivalCharge', needed: 'energyNeeded' },
    within: { arrival: 0.05, needed: 0.005 },
    cases: [{ battery: 75, charge: 80, consumption: 18, trip: 250 }, { battery: 58, charge: 95, consumption: 15.4, trip: 310 }, { battery: 40, charge: 62.5, consumption: 21.3, trip: 84 }],
    covers: (args) => args.consumptionUnit === 'kWh/100km' && args.tripUnit === 'km',
  },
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
