// Materials and shipping: concrete, paint and tiles for a job, the volumetric weight
// couriers charge by, and cubic metres for freight and container loading.
import type { Engine } from '../../registry.ts';
import { need, nonNegative, num, optNum, out, positive, roundTo, ceilUp } from './util.ts';

const FT = 0.3048; // metres per foot, exact
const IN = 0.0254; // metres per inch, exact
const LB = 0.45359237; // kilograms per pound, exact
const FT3 = FT ** 3;
const YD3 = (3 * FT) ** 3;

const units = { type: 'enum' as const, values: ['metric', 'imperial'], default: 'metric' };

// Bagged concrete mix: an 80 lb bag makes about 0.6 cubic feet, so a bag yields its weight / 2136 kg per m³.
const MIX_KG_PER_M3 = (80 * LB) / (0.6 * FT3);
const BAGS_KG = [20, 25, 30];
const BAGS_LB = [40, 60, 80];

export const concrete: Engine = {
  id: 'calc-concrete',
  params: {
    shape: { type: 'enum', values: ['slab', 'round-column'], default: 'slab', description: 'slab (also footings and walls): length × width × thickness; round-column: diameter and height.' },
    units: { ...units, description: 'metric: lengths in metres and slab thickness in cm; imperial: lengths in feet and thickness in inches.' },
    length: optNum('Slab length (m or ft).'),
    width: optNum('Slab width (m or ft).'),
    thickness: optNum('Slab thickness (cm or in).'),
    diameter: optNum('Column diameter (m or ft).'),
    height: optNum('Column height (m or ft).'),
    quantity: num('How many identical pours.', 1),
    wastePercent: num('Extra for spillage and uneven ground, in percent.', 10),
  },
  run({ shape, units: system, length, width, thickness, diameter, height, quantity, wastePercent }) {
    const metric = system === 'metric';
    const big = metric ? 1 : FT;
    let one: number;
    if (shape === 'slab') {
      need(length !== undefined && width !== undefined && thickness !== undefined, 'A slab needs "length", "width" and "thickness"');
      positive('length', length); positive('width', width); positive('thickness', thickness);
      one = length * big * width * big * thickness * (metric ? 0.01 : IN);
    } else {
      need(diameter !== undefined && height !== undefined, 'A round column needs "diameter" and "height"');
      positive('diameter', diameter); positive('height', height);
      one = Math.PI * ((diameter * big) / 2) ** 2 * height * big;
    }
    need(Number.isInteger(quantity) && quantity >= 1, '"quantity" must be a whole number, 1 or more');
    need(wastePercent >= 0 && wastePercent <= 100, '"wastePercent" must be between 0 and 100');
    const net = one * quantity;
    const total = net * (1 + wastePercent / 100);
    const bagsKg = Object.fromEntries(BAGS_KG.map((kg) => [`${kg}kg`, ceilUp(total / (kg / MIX_KG_PER_M3))]));
    const bagsLb = Object.fromEntries(BAGS_LB.map((lb) => [`${lb}lb`, ceilUp(total / ((lb * LB) / MIX_KG_PER_M3))]));
    const result = out({
      cubicMetres: roundTo(total, 3), cubicYards: roundTo(total / YD3, 3), cubicFeet: roundTo(total / FT3, 2),
      withoutWasteCubicMetres: roundTo(net, 3),
      bags: metric ? bagsKg : bagsLb,
      otherBags: metric ? bagsLb : bagsKg,
      note: `Bags are pre-mixed concrete at about 0.6 cubic feet per 80 lb (${roundTo(25 / MIX_KG_PER_M3, 4)} m³ per 25 kg); check the yield printed on the bag.`,
    });
    // Sizes typed in the wrong unit give a believable but wrong answer, so they are pointed out.
    const warnings: string[] = [];
    if (shape === 'slab' && thickness! < 1) {
      warnings.push(metric
        ? `The thickness is in centimetres: ${thickness} cm is under 1 cm. For ${thickness} m, type ${roundTo(thickness! * 100, 2)}.`
        : `The thickness is in inches: ${thickness} in is under 1 inch. For ${thickness} ft, type ${roundTo(thickness! * 12, 2)}.`);
    }
    const longest = shape === 'slab' ? Math.max(length!, width!) : Math.max(diameter!, height!);
    if (longest > (metric ? 100 : 300)) warnings.push(`A side of ${longest} ${metric ? 'm' : 'ft'} is very long; lengths are in ${metric ? 'metres' : 'feet'}, not ${metric ? 'centimetres' : 'inches'}.`);
    if (total > 1) warnings.push(`For ${metric ? `${roundTo(total, 2)} m³` : `${roundTo(total / YD3, 2)} yd³`} a ready-mix delivery (or a mixer with loose cement, sand and gravel) is usually cheaper and easier than bags.`);
    const d: Record<string, any> = { ...(result.data as Record<string, any>), ...(warnings.length ? { warnings } : {}) };
    const list = (bags: Record<string, number>) => Object.entries(bags).map(([size, count]) => `${count} × ${size.replace(/(\d)([a-z])/, '$1 $2')}`).join(', ');
    return {
      text: [
        `concrete: ${d.cubicMetres} m³ (${d.cubicYards} yd³, ${d.cubicFeet} ft³), including ${wastePercent}% extra`,
        `without the extra: ${d.withoutWasteCubicMetres} m³`,
        `pre-mixed bags: ${list(d.bags)} (or ${list(d.otherBags)})`,
        d.note,
      ].join('\n'),
      ...(warnings.length ? { note: warnings.join(' ') } : {}),
      data: d,
    };
  },
};

export const paint: Engine = {
  id: 'calc-paint',
  params: {
    units: { ...units, description: 'metric: metres, litres and m² per litre; imperial: feet, US gallons and ft² per gallon.' },
    roomLength: optNum('Room length (m or ft); with roomWidth and wallHeight, the four walls are measured.'),
    roomWidth: optNum('Room width (m or ft).'),
    wallHeight: optNum('Wall height (m or ft).'),
    wallArea: optNum('Or the area to paint directly (m² or ft²), instead of room sizes.'),
    doors: num('Doors to leave out, each taken as 1.9 m² (20 ft²).', 1),
    windows: num('Windows to leave out, each taken as 1.5 m² (15 ft²).', 1),
    includeCeiling: { type: 'boolean', default: false, description: 'Paint the ceiling too (room sizes only).' },
    coats: num('Number of coats.', 2),
    coverage: optNum('How far the paint goes: m² per litre (default 10) or ft² per gallon (default 350); the tin says.'),
    tinSize: optNum('Size of one tin, in litres (default 2.5) or gallons (default 1).'),
  },
  run({ units: system, roomLength, roomWidth, wallHeight, wallArea, doors, windows, includeCeiling, coats, coverage, tinSize }) {
    const metric = system === 'metric';
    const room = roomLength !== undefined || roomWidth !== undefined || wallHeight !== undefined;
    need(room !== (wallArea !== undefined), 'Give either "wallArea" or all of "roomLength", "roomWidth" and "wallHeight"');
    let area: number;
    if (room) {
      need(roomLength !== undefined && roomWidth !== undefined && wallHeight !== undefined, 'Room sizes need "roomLength", "roomWidth" and "wallHeight"');
      positive('roomLength', roomLength); positive('roomWidth', roomWidth); positive('wallHeight', wallHeight);
      area = 2 * (roomLength + roomWidth) * wallHeight + (includeCeiling ? roomLength * roomWidth : 0);
    } else {
      positive('wallArea', wallArea!);
      area = wallArea!;
    }
    need(Number.isInteger(doors) && doors >= 0 && Number.isInteger(windows) && windows >= 0, '"doors" and "windows" must be whole numbers, 0 or more');
    need(Number.isInteger(coats) && coats >= 1 && coats <= 10, '"coats" must be a whole number from 1 to 10');
    const openings = doors * (metric ? 1.9 : 20) + windows * (metric ? 1.5 : 15);
    const paintable = area - openings;
    need(paintable > 0, 'The doors and windows cover all of the area; check the sizes');
    const spread = coverage ?? (metric ? 10 : 350);
    const tin = tinSize ?? (metric ? 2.5 : 1);
    positive('coverage', spread);
    positive('tinSize', tin);
    const amount = (paintable * coats) / spread;
    const unit = metric ? 'litres' : 'gallons';
    return out({
      paint: roundTo(amount, 2), unit, tins: ceilUp(amount / tin), tinSize: tin,
      paintableArea: roundTo(paintable, 2), areaUnit: metric ? 'm2' : 'ft2', perCoat: roundTo(amount / coats, 2),
      note: `Assumes ${spread} ${metric ? 'm² per litre' : 'ft² per gallon'} for each coat; rough or porous walls and strong colour changes take more.`,
    });
  },
};

export const tiles: Engine = {
  id: 'calc-tiles',
  params: {
    units: { ...units, description: 'metric: area sides in metres and tiles in cm; imperial: area sides in feet and tiles in inches.' },
    areaLength: num('Length of the floor or wall (m or ft).'),
    areaWidth: num('Width of the floor or wall (m or ft).'),
    tileLength: num('Tile length (cm or in).'),
    tileWidth: num('Tile width (cm or in).'),
    jointMm: num('Grout joint width in millimetres (1/8 in is about 3 mm).', 3),
    wastePercent: num('Extra for cuts and breakage, in percent: about 10 for straight lay, 15 for diagonal or herringbone.', 10),
    tilesPerBox: optNum('Tiles in a box, to count boxes.'),
    tileThicknessMm: num('Tile thickness in mm, for the grout estimate.', 8),
  },
  run({ units: system, areaLength, areaWidth, tileLength, tileWidth, jointMm, wastePercent, tilesPerBox, tileThicknessMm }) {
    const metric = system === 'metric';
    for (const [name, value] of Object.entries({ areaLength, areaWidth, tileLength, tileWidth, tileThicknessMm })) positive(name, value);
    nonNegative('jointMm', jointMm);
    need(wastePercent >= 0 && wastePercent <= 100, '"wastePercent" must be between 0 and 100');
    const areaM2 = areaLength * areaWidth * (metric ? 1 : FT * FT);
    const [a, b] = [tileLength, tileWidth].map((side) => side * (metric ? 10 : 25.4)) as [number, number]; // mm
    const perTile = ((a + jointMm) * (b + jointMm)) / 1e6; // m² each tile covers with its joint
    const exact = areaM2 / perTile;
    const needed = ceilUp(exact * (1 + wastePercent / 100));
    // Grout: kg per m² = (A + B) / (A × B) × joint width × joint depth × 1.6 (mm, and a density of 1.6 kg/L).
    const groutKg = jointMm > 0 ? ((a + b) / (a * b)) * jointMm * tileThicknessMm * 1.6 * areaM2 : 0;
    if (tilesPerBox !== undefined) need(Number.isInteger(tilesPerBox) && tilesPerBox >= 1, '"tilesPerBox" must be a whole number, 1 or more');
    return out({
      tiles: needed, tilesWithoutWaste: Math.ceil(exact - 1e-9), boxes: tilesPerBox ? Math.ceil(needed / tilesPerBox) : undefined,
      areaM2: roundTo(areaM2, 3), areaFt2: roundTo(areaM2 / (FT * FT), 2), groutKg: roundTo(groutKg, 2),
    });
  },
};

const DIVISORS = { cm: [4000, 5000, 6000], in: [139, 166, 194] };

export const dimensionalWeight: Engine = {
  id: 'calc-dimensional-weight',
  params: {
    length: num('Parcel length (cm or in).'),
    width: num('Parcel width (cm or in).'),
    height: num('Parcel height (cm or in).'),
    unit: { type: 'enum', values: ['cm', 'in'], default: 'cm', description: 'cm gives kilograms; in gives pounds.' },
    actualWeight: optNum('What the parcel weighs on a scale (kg or lb), to find the chargeable weight.'),
    divisor: optNum('The carrier\'s divisor: 5000 by default for cm and kg (6000 and 4000 are also common), 139 for inches and pounds (166 also seen).'),
  },
  run({ length, width, height, unit, actualWeight, divisor }) {
    positive('length', length); positive('width', width); positive('height', height);
    const metric = unit === 'cm';
    const d = divisor ?? (metric ? 5000 : 139);
    positive('divisor', d);
    const volume = length * width * height;
    const volumetric = volume / d;
    const weightUnit = metric ? 'kg' : 'lb';
    // Carriers bill in steps: the next 0.5 kg, or the next whole pound.
    const billable = (w: number) => (metric ? Math.ceil(w * 2 - 1e-9) / 2 : Math.ceil(w - 1e-9));
    let chargeable: number | undefined;
    let basis: string | undefined;
    if (actualWeight !== undefined) {
      positive('actualWeight', actualWeight);
      chargeable = Math.max(volumetric, actualWeight);
      basis = volumetric > actualWeight ? 'volumetric weight' : 'actual weight';
    }
    const byDivisor = Object.fromEntries(DIVISORS[metric ? 'cm' : 'in'].map((x) => [String(x), roundTo(volume / x, 3)]));
    const result = out({
      volumetricWeight: roundTo(volumetric, 3), weightUnit, divisor: d,
      chargeableWeight: chargeable === undefined ? undefined : roundTo(chargeable, 3),
      billedAs: chargeable === undefined ? undefined : billable(chargeable),
      chargedBy: basis,
      byDivisor,
      note: `Volumetric weight = length × width × height / ${d}. Divisors and rounding rules differ by carrier and service; check yours.`,
    });
    // The comparison in words: "divisor 4000 → 15 kg, 5000 → 12 kg, 6000 → 10 kg".
    const compared = `by divisor: ${Object.entries(byDivisor).map(([x, w]) => `${x} → ${w} ${weightUnit}`).join(', ')}`;
    return { ...result, text: result.text.replace(/^byDivisor: .*$/m, compared) };
  },
};

// Inside volumes of standard dry containers; makers differ by a few percent.
const CONTAINERS = { '20ft': 33.2, '40ft': 67.7, '40ft-high-cube': 76.3 };

export const cbm: Engine = {
  id: 'calc-cbm',
  params: {
    length: num('Carton length (cm or in).'),
    width: num('Carton width (cm or in).'),
    height: num('Carton height (cm or in).'),
    unit: { type: 'enum', values: ['cm', 'in', 'm'], default: 'cm', description: 'Unit of the carton sides.' },
    cartons: num('Number of cartons.', 1),
    cartonWeightKg: optNum('Gross weight of one carton in kg, for total weight and the sea-freight chargeable unit.'),
    loadFactorPercent: num('Share of a container that cartons can really fill, in percent; 80 to 90 is typical.', 85),
  },
  run({ length, width, height, unit, cartons, cartonWeightKg, loadFactorPercent }) {
    positive('length', length); positive('width', width); positive('height', height);
    need(Number.isInteger(cartons) && cartons >= 1, '"cartons" must be a whole number, 1 or more');
    need(loadFactorPercent > 0 && loadFactorPercent <= 100, '"loadFactorPercent" must be above 0 and at most 100');
    const scale = unit === 'cm' ? 0.01 : unit === 'in' ? IN : 1;
    const each = length * scale * width * scale * height * scale;
    const total = each * cartons;
    const containers = Object.fromEntries(Object.entries(CONTAINERS).map(([name, capacity]) => [name, {
      capacityM3: capacity,
      fillPercent: roundTo((total / capacity) * 100, 1),
      containersNeeded: Math.ceil(total / (capacity * loadFactorPercent / 100) - 1e-9),
      cartonsPerContainer: Math.floor((capacity * loadFactorPercent) / 100 / each + 1e-9),
    }]));
    let weight: Record<string, unknown> = {};
    if (cartonWeightKg !== undefined) {
      positive('cartonWeightKg', cartonWeightKg);
      const kg = cartonWeightKg * cartons;
      weight = { totalWeightKg: roundTo(kg, 2), chargeableUnitsLcl: roundTo(Math.max(total, kg / 1000), 3) };
    }
    const { data } = out({
      cbmPerCarton: roundTo(each, 4), totalCbm: roundTo(total, 3), totalCubicFeet: roundTo(total / FT3, 2),
      ...weight,
      containers,
      note: `Container capacities are typical inside volumes; cartons per container assumes ${loadFactorPercent}% of the space can be filled and ignores weight limits. LCL sea freight charges the larger of cubic metres and tonnes.`,
    }) as { data: Record<string, any> };
    const text = [
      `per carton: ${data.cbmPerCarton} m³`,
      `total: ${data.totalCbm} m³ (${data.totalCubicFeet} ft³) for ${cartons} carton${cartons === 1 ? '' : 's'}`,
      ...(data.totalWeightKg === undefined ? [] : [`total weight: ${data.totalWeightKg} kg; LCL chargeable units: ${data.chargeableUnitsLcl}`]),
      ...Object.entries(containers).map(([name, c]) => `${name} container (${c.capacityM3} m³): ${c.fillPercent}% full, about ${c.cartonsPerContainer} cartons fit, ${c.containersNeeded} needed`),
      data.note,
    ];
    return { text: text.join('\n'), data };
  },
};
