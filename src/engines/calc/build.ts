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
  formula: [
    {
      title: 'A slab, in metres and centimetres',
      when: { shape: 'slab', units: 'metric' },
      lines: ['V = net × (1 + waste ÷ 100)', 'net = l × w × t ÷ 100 × n', 'bags = ceil(V × D ÷ 25)', 'D = 80 × 0.45359237 ÷ (0.6 × 0.3048³)'],
      where: { V: 'the concrete to order, in cubic metres', net: 'the volume without the extra, in cubic metres', bags: 'the 25 kg bags of pre-mixed concrete', D: 'the kilograms of bagged mix that make a cubic metre', l: 'the length in metres', w: 'the width in metres', t: 'the thickness in centimetres', n: 'the number of identical pours', waste: 'the extra for spillage and uneven ground, in percent' },
      assumes: ['An 80 lb bag of pre-mixed concrete makes about 0.6 cubic feet; the yield printed on the bag decides.', 'A pound is 0.45359237 kg and a foot is 0.3048 m.'],
      inputs: { l: 'length', w: 'width', t: 'thickness', n: 'quantity', waste: 'wastePercent' },
      results: { V: 'cubicMetres', net: 'withoutWasteCubicMetres', bags: 'bags.25kg' },
      within: { V: 0.0005, net: 0.0005 },
      cases: [{ length: 4, width: 3, thickness: 10 }, { length: 2.4, width: 1.8, thickness: 7.5, wastePercent: 5 }, { length: 6, width: 0.45, thickness: 30, quantity: 2 }],
    },
    {
      title: 'A slab, in feet and inches',
      when: { shape: 'slab', units: 'imperial' },
      lines: ['V = net × (1 + waste ÷ 100)', 'net = l × w × t ÷ 12 × n', 'yards = V ÷ 27', 'bags = ceil(V ÷ 0.6)'],
      where: { V: 'the concrete to order, in cubic feet', yards: 'the same in cubic yards', net: 'the volume without the extra, in cubic feet', bags: 'the 80 lb bags of pre-mixed concrete', l: 'the length in feet', w: 'the width in feet', t: 'the thickness in inches', n: 'the number of identical pours', waste: 'the extra for spillage and uneven ground, in percent' },
      assumes: ['An 80 lb bag of pre-mixed concrete makes about 0.6 cubic feet; the yield printed on the bag decides.'],
      inputs: { l: 'length', w: 'width', t: 'thickness', n: 'quantity', waste: 'wastePercent' },
      results: { V: 'cubicFeet', yards: 'cubicYards', bags: 'bags.80lb' },
      within: { V: 0.005, yards: 0.0005 },
      cases: [{ units: 'imperial', length: 10, width: 10, thickness: 4, wastePercent: 0 }, { units: 'imperial', length: 12, width: 8.5, thickness: 5 }, { units: 'imperial', length: 20, width: 1.5, thickness: 8, quantity: 2, wastePercent: 5 }],
    },
    {
      title: 'A round column, in metres',
      when: { shape: 'round-column', units: 'metric' },
      lines: ['V = net × (1 + waste ÷ 100)', 'net = π × (d ÷ 2)² × h × n', 'bags = ceil(V × D ÷ 25)', 'D = 80 × 0.45359237 ÷ (0.6 × 0.3048³)'],
      where: { V: 'the concrete to order, in cubic metres', net: 'the volume without the extra, in cubic metres', bags: 'the 25 kg bags of pre-mixed concrete', D: 'the kilograms of bagged mix that make a cubic metre', d: 'the diameter in metres', h: 'the height in metres', n: 'the number of identical pours', waste: 'the extra for spillage and uneven ground, in percent' },
      assumes: ['An 80 lb bag of pre-mixed concrete makes about 0.6 cubic feet; the yield printed on the bag decides.', 'A pound is 0.45359237 kg and a foot is 0.3048 m.'],
      inputs: { d: 'diameter', h: 'height', n: 'quantity', waste: 'wastePercent' },
      results: { V: 'cubicMetres', net: 'withoutWasteCubicMetres', bags: 'bags.25kg' },
      within: { V: 0.0005, net: 0.0005 },
      cases: [{ shape: 'round-column', diameter: 0.3, height: 1, quantity: 4 }, { shape: 'round-column', diameter: 0.45, height: 2.4 }, { shape: 'round-column', diameter: 0.25, height: 0.9, quantity: 6, wastePercent: 5 }],
    },
    {
      title: 'A round column, in feet',
      when: { shape: 'round-column', units: 'imperial' },
      lines: ['V = net × (1 + waste ÷ 100)', 'net = π × (d ÷ 2)² × h × n', 'yards = V ÷ 27', 'bags = ceil(V ÷ 0.6)'],
      where: { V: 'the concrete to order, in cubic feet', yards: 'the same in cubic yards', net: 'the volume without the extra, in cubic feet', bags: 'the 80 lb bags of pre-mixed concrete', d: 'the diameter in feet', h: 'the height in feet', n: 'the number of identical pours', waste: 'the extra for spillage and uneven ground, in percent' },
      assumes: ['An 80 lb bag of pre-mixed concrete makes about 0.6 cubic feet; the yield printed on the bag decides.'],
      inputs: { d: 'diameter', h: 'height', n: 'quantity', waste: 'wastePercent' },
      results: { V: 'cubicFeet', yards: 'cubicYards', bags: 'bags.80lb' },
      within: { V: 0.005, yards: 0.0005 },
      cases: [{ shape: 'round-column', units: 'imperial', diameter: 1, height: 4, quantity: 4 }, { shape: 'round-column', units: 'imperial', diameter: 1.5, height: 8 }, { shape: 'round-column', units: 'imperial', diameter: 0.75, height: 3, quantity: 6, wastePercent: 5 }],
    },
  ],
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
  formula: [
    {
      title: 'A room, in metres and litres',
      when: { units: 'metric' },
      lines: ['paint = A × coats ÷ c', 'A = 2 × (l + w) × h − 1.9 × doors − 1.5 × windows', 'tins = ceil(paint ÷ tin)'],
      where: {
        paint: 'the paint in litres', A: 'the area to paint, in square metres', tins: 'the tins to buy', l: 'the length of the room', w: 'the width of the room', h: 'the height of the walls',
        doors: 'the number of doors', windows: 'the number of windows', coats: 'the number of coats', c: 'the square metres a litre covers in one coat', tin: 'the size of one tin in litres',
      },
      assumes: [
        'A door is taken as 1.9 m² and a window as 1.5 m²; without figures of your own, a litre covers 10 m² and a tin holds 2.5 litres.',
        'An area typed directly takes the place of 2 × (l + w) × h, and painting the ceiling adds l × w.',
      ],
      inputs: { l: 'roomLength', w: 'roomWidth', h: 'wallHeight', doors: 'doors', windows: 'windows', coats: 'coats', c: 'coverage', tin: 'data:tinSize' },
      results: { paint: 'paint', A: 'paintableArea', tins: 'tins' },
      within: { paint: 0.005, A: 0.005 },
      cases: [{ roomLength: 4, roomWidth: 3, wallHeight: 2.5, coverage: 10 }, { roomLength: 5.2, roomWidth: 3.6, wallHeight: 2.4, coverage: 12, doors: 2, windows: 3 }, { roomLength: 3.1, roomWidth: 2.7, wallHeight: 2.6, coverage: 11, coats: 3, tinSize: 5 }],
      covers: (args) => args.roomLength !== undefined && args.coverage !== undefined && !args.includeCeiling,
    },
    {
      title: 'A room, in feet and US gallons',
      when: { units: 'imperial' },
      lines: ['paint = A × coats ÷ c', 'A = 2 × (l + w) × h − 20 × doors − 15 × windows', 'tins = ceil(paint ÷ tin)'],
      where: {
        paint: 'the paint in US gallons', A: 'the area to paint, in square feet', tins: 'the tins to buy', l: 'the length of the room', w: 'the width of the room', h: 'the height of the walls',
        doors: 'the number of doors', windows: 'the number of windows', coats: 'the number of coats', c: 'the square feet a gallon covers in one coat', tin: 'the size of one tin in gallons',
      },
      assumes: [
        'A door is taken as 20 ft² and a window as 15 ft²; without figures of your own, a gallon covers 350 ft² and a tin holds 1 gallon.',
        'An area typed directly takes the place of 2 × (l + w) × h, and painting the ceiling adds l × w.',
      ],
      inputs: { l: 'roomLength', w: 'roomWidth', h: 'wallHeight', doors: 'doors', windows: 'windows', coats: 'coats', c: 'coverage', tin: 'data:tinSize' },
      results: { paint: 'paint', A: 'paintableArea', tins: 'tins' },
      within: { paint: 0.005, A: 0.005 },
      cases: [{ units: 'imperial', roomLength: 14, roomWidth: 11, wallHeight: 8, coverage: 350 }, { units: 'imperial', roomLength: 18, roomWidth: 12.5, wallHeight: 9, coverage: 400, doors: 2, windows: 3 }, { units: 'imperial', roomLength: 10, roomWidth: 9, wallHeight: 8, coverage: 325, coats: 3 }],
      covers: (args) => args.roomLength !== undefined && args.coverage !== undefined && !args.includeCeiling,
    },
  ],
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
  formula: [
    {
      title: 'Metres and centimetres',
      when: { units: 'metric' },
      lines: ['tiles = ceil(A ÷ each × (1 + waste ÷ 100))', 'bare = ceil(A ÷ each)', 'A = l × w', 'each = (10 × a + j) × (10 × b + j) ÷ 1000000', 'grout = (a + b) ÷ (10 × a × b) × j × t × 1.6 × A'],
      where: {
        tiles: 'the tiles to buy', bare: 'the tiles without the extra', A: 'the area in square metres', each: 'the area one tile covers with its joint, in square metres',
        grout: 'the grout in kilograms', l: 'the length of the floor or wall in metres', w: 'its width in metres', a: 'the length of a tile in centimetres', b: 'the width of a tile in centimetres',
        j: 'the width of the grout joint in millimetres', t: 'the thickness of a tile in millimetres', waste: 'the extra for cuts and breakage, in percent',
      },
      assumes: ['The joint is filled to the depth of the tile with grout of 1.6 kg a litre.', 'The grout is rounded to two decimal places.'],
      inputs: { l: 'areaLength', w: 'areaWidth', a: 'tileLength', b: 'tileWidth', j: 'jointMm', t: 'tileThicknessMm', waste: 'wastePercent' },
      results: { tiles: 'tiles', bare: 'tilesWithoutWaste', A: 'areaM2', grout: 'groutKg' },
      within: { A: 0.0005, grout: 0.005 },
      cases: [{ areaLength: 3, areaWidth: 2, tileLength: 30, tileWidth: 30 }, { areaLength: 4.2, areaWidth: 2.7, tileLength: 60, tileWidth: 30, jointMm: 2, wastePercent: 15 }, { areaLength: 1.8, areaWidth: 2.4, tileLength: 7.5, tileWidth: 15, jointMm: 4, tileThicknessMm: 6 }],
    },
    {
      title: 'Feet and inches',
      when: { units: 'imperial' },
      lines: ['tiles = ceil(A ÷ each × (1 + waste ÷ 100))', 'bare = ceil(A ÷ each)', 'A = feet × 0.3048²', 'each = (25.4 × a + j) × (25.4 × b + j) ÷ 1000000', 'grout = (a + b) ÷ (25.4 × a × b) × j × t × 1.6 × A', 'feet = l × w'],
      where: {
        tiles: 'the tiles to buy', bare: 'the tiles without the extra', A: 'the area in square metres', each: 'the area one tile covers with its joint, in square metres',
        grout: 'the grout in kilograms', feet: 'the area in square feet', l: 'the length of the floor or wall in feet', w: 'its width in feet', a: 'the length of a tile in inches', b: 'the width of a tile in inches',
        j: 'the width of the grout joint in millimetres', t: 'the thickness of a tile in millimetres', waste: 'the extra for cuts and breakage, in percent',
      },
      assumes: ['The joint is filled to the depth of the tile with grout of 1.6 kg a litre.', 'The grout is rounded to two decimal places.'],
      inputs: { l: 'areaLength', w: 'areaWidth', a: 'tileLength', b: 'tileWidth', j: 'jointMm', t: 'tileThicknessMm', waste: 'wastePercent' },
      results: { tiles: 'tiles', bare: 'tilesWithoutWaste', A: 'areaM2', grout: 'groutKg', feet: 'areaFt2' },
      within: { A: 0.0005, grout: 0.005, feet: 0.005 },
      cases: [{ units: 'imperial', areaLength: 10, areaWidth: 12, tileLength: 12, tileWidth: 12, jointMm: 0 }, { units: 'imperial', areaLength: 14, areaWidth: 9.5, tileLength: 24, tileWidth: 12, jointMm: 2, wastePercent: 15 }, { units: 'imperial', areaLength: 6, areaWidth: 8, tileLength: 3, tileWidth: 6, jointMm: 4, tileThicknessMm: 6 }],
    },
    {
      title: 'Boxes to buy',
      lines: ['boxes = ceil(tiles ÷ n)'],
      where: { boxes: 'the boxes to buy', tiles: 'the tiles to buy', n: 'the tiles in a box' },
      inputs: { tiles: 'data:tiles', n: 'tilesPerBox' },
      results: { boxes: 'boxes' },
      cases: [{ areaLength: 3, areaWidth: 2, tileLength: 30, tileWidth: 30, tilesPerBox: 10 }, { areaLength: 4.2, areaWidth: 2.7, tileLength: 60, tileWidth: 30, tilesPerBox: 6 }, { units: 'imperial', areaLength: 10, areaWidth: 12, tileLength: 12, tileWidth: 12, tilesPerBox: 11 }],
    },
  ],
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
  formula: {
    lines: ['volumetric = l × w × h ÷ d', 'chargeable = max(volumetric, actual)'],
    where: {
      volumetric: 'the volumetric weight', chargeable: 'the weight the carrier charges for', l: 'the length of the parcel', w: 'its width', h: 'its height',
      d: 'the divisor of the carrier', actual: 'the weight of the parcel on a scale',
    },
    assumes: [
      'Sides in centimetres give kilograms, with a divisor of 5000 unless you give another; sides in inches give pounds, with 139.',
      'Carriers then bill the next half kilogram or the next whole pound.',
      'The weights are rounded to three decimal places.',
    ],
    inputs: { l: 'length', w: 'width', h: 'height', d: 'data:divisor', actual: 'actualWeight' },
    results: { volumetric: 'volumetricWeight', chargeable: 'chargeableWeight' },
    within: 0.0005,
    cases: [{ length: 50, width: 40, height: 30, actualWeight: 8 }, { length: 12, width: 12, height: 12, unit: 'in', actualWeight: 15 }, { length: 35, width: 25, height: 12, actualWeight: 4.2, divisor: 6000 }],
    covers: (args) => args.actualWeight !== undefined,
  },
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
  formula: [
    {
      title: 'Sides in centimetres',
      when: { unit: 'cm' },
      lines: ['each = l × w × h ÷ 1000000', 'total = each × n', 'feet = total ÷ 0.3048³'],
      where: { each: 'the volume of one carton in cubic metres', total: 'the volume of all the cartons in cubic metres', feet: 'the same in cubic feet', l: 'the length of a carton in centimetres', w: 'its width', h: 'its height', n: 'the number of cartons' },
      assumes: ['A foot is 0.3048 m, and the volumes are rounded: one carton to four decimal places, the total to three.'],
      inputs: { l: 'length', w: 'width', h: 'height', n: 'cartons' },
      results: { each: 'cbmPerCarton', total: 'totalCbm', feet: 'totalCubicFeet' },
      within: { each: 0.00005, total: 0.0005, feet: 0.005 },
      cases: [{ length: 60, width: 40, height: 50, cartons: 100 }, { length: 45, width: 32.5, height: 28, cartons: 36 }, { length: 120, width: 80, height: 95, cartons: 4 }],
    },
    {
      title: 'Sides in inches',
      when: { unit: 'in' },
      lines: ['each = l × w × h × 0.0254³', 'total = each × n', 'feet = total ÷ 0.3048³'],
      where: { each: 'the volume of one carton in cubic metres', total: 'the volume of all the cartons in cubic metres', feet: 'the same in cubic feet', l: 'the length of a carton in inches', w: 'its width', h: 'its height', n: 'the number of cartons' },
      assumes: ['A foot is 0.3048 m, and the volumes are rounded: one carton to four decimal places, the total to three.'],
      inputs: { l: 'length', w: 'width', h: 'height', n: 'cartons' },
      results: { each: 'cbmPerCarton', total: 'totalCbm', feet: 'totalCubicFeet' },
      within: { each: 0.00005, total: 0.0005, feet: 0.005 },
      cases: [{ length: 24, width: 16, height: 20, cartons: 100, unit: 'in' }, { length: 18, width: 12.5, height: 11, cartons: 36, unit: 'in' }, { length: 48, width: 40, height: 37, cartons: 4, unit: 'in' }],
    },
    {
      title: 'Sides in metres',
      when: { unit: 'm' },
      lines: ['each = l × w × h', 'total = each × n', 'feet = total ÷ 0.3048³'],
      where: { each: 'the volume of one carton in cubic metres', total: 'the volume of all the cartons in cubic metres', feet: 'the same in cubic feet', l: 'the length of a carton in metres', w: 'its width', h: 'its height', n: 'the number of cartons' },
      assumes: ['A foot is 0.3048 m, and the volumes are rounded: one carton to four decimal places, the total to three.'],
      inputs: { l: 'length', w: 'width', h: 'height', n: 'cartons' },
      results: { each: 'cbmPerCarton', total: 'totalCbm', feet: 'totalCubicFeet' },
      within: { each: 0.00005, total: 0.0005, feet: 0.005 },
      cases: [{ length: 0.6, width: 0.4, height: 0.5, cartons: 100, unit: 'm' }, { length: 0.45, width: 0.325, height: 0.28, cartons: 36, unit: 'm' }, { length: 1.2, width: 0.8, height: 0.95, cartons: 4, unit: 'm' }],
    },
    {
      title: 'Weight, and what LCL sea freight charges for',
      lines: ['weight = W × n', 'units = max(total, weight ÷ 1000)'],
      where: { weight: 'the weight of all the cartons in kilograms', units: 'the chargeable units', W: 'the gross weight of one carton in kilograms', n: 'the number of cartons', total: 'the volume of all the cartons in cubic metres' },
      assumes: ['LCL sea freight charges the larger of the cubic metres and the tonnes.'],
      inputs: { W: 'cartonWeightKg', n: 'cartons', total: 'data:totalCbm' },
      results: { weight: 'totalWeightKg', units: 'chargeableUnitsLcl' },
      within: { weight: 0.005, units: 0.0005 },
      cases: [{ length: 60, width: 40, height: 50, cartons: 100, cartonWeightKg: 15 }, { length: 30, width: 20, height: 15, cartons: 240, cartonWeightKg: 18.5 }, { length: 45, width: 32.5, height: 28, cartons: 36, cartonWeightKg: 9.2 }],
      covers: (args) => args.cartonWeightKg !== undefined,
    },
  ],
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
