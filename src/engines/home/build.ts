// Building and DIY quantities: flooring, mulch and gravel, roofing, roof pitch, drywall,
// wallpaper, bricks, fences, decks, stairs and board feet. Every answer is plain geometry
// plus a waste allowance; the notes say what each one assumes.
import { capitalised } from '../../value-labels.ts';
import type { Engine, ToolResult } from '../../registry.ts';
import { need, nonNegative, num, optNum, out, positive, roundTo, ceilUp } from '../calc/util.ts';
import { cents, moneyOut } from '../money/fixed.ts';

const FT = 0.3048; // metres per foot, exact
const IN = 0.0254; // metres per inch, exact
const FT2 = FT * FT;
const FT3 = FT ** 3;
const YD3 = (3 * FT) ** 3;

const units = { type: 'enum' as const, values: ['metric', 'imperial'], default: 'metric' };
const up = ceilUp;

function waste(value: number) {
  need(value >= 0 && value <= 100, '"wastePercent" must be between 0 and 100');
}

/**
 * A result whose text writes the area unit after the values named in `keys` (withWaste: 1408 ft²) and
 * shows money given as cents with two decimals (3,265.29); the data keeps plain numbers and areaUnit.
 */
function areaOut(record: Record<string, unknown>, keys: string[], unit: string): ToolResult {
  const shown = { ...record, areaUnit: undefined, ...Object.fromEntries(keys.map((key) => [key, `${record[key]} ${unit}`])) };
  return { ...moneyOut(record), text: moneyOut(shown).text };
}

function wholeAtLeast(name: string, value: number, min: number) {
  need(Number.isInteger(value) && value >= min, `"${name}" must be a whole number, ${min} or more`);
}

/** Area from length × width, or given directly, in the input's square units. */
function areaOf(length: number | undefined, width: number | undefined, area: number | undefined, what: string): number {
  if (area !== undefined) {
    need(length === undefined && width === undefined, `Give either "area" or "length" and "width" of the ${what}, not both`);
    positive('area', area);
    return area;
  }
  need(length !== undefined && width !== undefined, `Give the ${what}'s "length" and "width", or its "area"`);
  positive('length', length); positive('width', width);
  need(Number.isFinite(length * width), `The ${what}'s "length" times "width" is too large to work with`);
  return length * width;
}

// ----- flooring -----

export const flooring: Engine = {
  id: 'home-flooring',
  formula: {
    lines: ['total = A × (1 + waste ÷ 100)', 'A = l × w', 'boxes = ceil(total ÷ box)'],
    where: {
      total: 'the flooring to buy, as an area', A: 'the area of the floor', boxes: 'the boxes to buy', waste: 'the extra for cuts and offcuts, in percent',
      l: 'the length of the room', w: 'the width of the room', box: 'the area one box covers',
    },
    assumes: [
      'The room is a rectangle; for another shape, give its area.',
      'Lengths in metres give square metres, and lengths in feet give square feet.',
    ],
    inputs: { l: 'length', w: 'width', waste: 'wastePercent', box: 'boxCoverage' },
    results: { total: 'withWaste', A: 'floorArea', boxes: 'boxes' },
    within: { total: 0.0005, A: 0.0005 },
    cases: [{ length: 5, width: 4, boxCoverage: 2.2 }, { length: 5.2, width: 3.85, wastePercent: 15, boxCoverage: 1.86 }, { units: 'imperial', length: 14.5, width: 11, wastePercent: 7.5, boxCoverage: 22.5 }],
    covers: (args) => args.area === undefined,
  },
  params: {
    units: { ...units, description: 'metric: metres and m²; imperial: feet and ft².' },
    length: optNum('Room length (m or ft).'),
    width: optNum('Room width (m or ft).'),
    area: optNum('Or the floor area directly (m² or ft²); add up L-shaped rooms as rectangles.'),
    wastePercent: num('Extra for cuts and offcuts, in percent: about 5 to 10 for straight laying, 15 for diagonal or herringbone.', 10),
    boxCoverage: optNum('Area one box or pack covers (m² or ft²), printed on the box; gives the number of boxes.'),
    pricePerBox: optNum('Price of one box, for a total cost.'),
  },
  run({ units: system, length, width, area, wastePercent, boxCoverage, pricePerBox }) {
    waste(wastePercent);
    const floor = areaOf(length, width, area, 'room');
    const total = floor * (1 + wastePercent / 100);
    need(Number.isFinite(total), 'The floor area is too large to work with');
    const metric = system === 'metric';
    const unit = metric ? 'm2' : 'ft2';
    let boxes: number | undefined;
    if (boxCoverage !== undefined) {
      positive('boxCoverage', boxCoverage);
      boxes = up(total / boxCoverage);
    }
    if (pricePerBox !== undefined) need(boxes !== undefined, '"pricePerBox" needs "boxCoverage" to count boxes');
    return areaOut({
      floorArea: roundTo(floor, 3), withWaste: roundTo(total, 3), areaUnit: unit,
      otherUnits: metric ? `${roundTo(total / FT2, 2)} ft²` : `${roundTo(total * FT2, 3)} m²`,
      boxes, cost: pricePerBox !== undefined && boxes !== undefined ? cents(pricePerBox, 'pricePerBox') * BigInt(boxes) : undefined,
      note: `Includes ${wastePercent}% extra for cuts; keep a spare box for repairs, and buy from one batch so the shade matches.`,
    }, ['floorArea', 'withWaste'], metric ? 'm²' : 'ft²');
  },
};

// ----- mulch, soil and gravel -----

// Typical loose bulk densities in tonnes per m³; real loads vary with moisture and grading.
const DENSITY: Record<string, number> = { mulch: 0.4, compost: 0.6, topsoil: 1.3, sand: 1.6, gravel: 1.6 };
const DENSITY_SAYS = `The weight is the volume times a typical loose density, in tonnes for each cubic metre: ${Object.entries(DENSITY).map(([name, t]) => `${name} ${t}`).join(', ')}.`;

export const mulch: Engine = {
  id: 'home-mulch',
  formula: [
    {
      title: 'Metric units',
      when: { units: 'metric' },
      lines: ['V = l × w × d ÷ 100', 'bags = ceil(V × 1000 ÷ bag)'],
      where: { V: 'the volume in cubic metres', bags: 'the number of bags', l: 'the length of the bed in metres', w: 'its width in metres', d: 'the depth to spread, in centimetres', bag: 'the size of one bag in litres' },
      assumes: ['A bag holds 50 litres unless another size is given, and a part of a bag is rounded up to a whole one.', DENSITY_SAYS],
      inputs: { l: 'length', w: 'width', d: 'depth', bag: 'bagSize' },
      results: { V: 'cubicMetres', bags: 'bags' },
      within: { V: 0.0005 },
      cases: [{ length: 10, width: 2, depth: 7.5, bagSize: 50 }, { length: 6.4, width: 1.8, depth: 6, bagSize: 70 }, { length: 12.5, width: 3.2, depth: 5, bagSize: 40, material: 'compost' }],
      covers: (args) => args.area === undefined && args.bagSize !== undefined,
    },
    {
      title: 'Feet and inches',
      when: { units: 'imperial' },
      lines: ['V = l × w × d ÷ 12', 'yards = V ÷ 27', 'bags = ceil(V ÷ bag)'],
      where: { V: 'the volume in cubic feet', yards: 'the volume in cubic yards', bags: 'the number of bags', l: 'the length of the bed in feet', w: 'its width in feet', d: 'the depth to spread, in inches', bag: 'the size of one bag in cubic feet' },
      assumes: ['A bag holds 2 cubic feet unless another size is given, and a part of a bag is rounded up to a whole one.'],
      inputs: { l: 'length', w: 'width', d: 'depth', bag: 'bagSize' },
      results: { V: 'cubicFeet', yards: 'cubicYards', bags: 'bags' },
      within: { V: 0.005, yards: 0.0005 },
      cases: [{ units: 'imperial', length: 20, width: 10, depth: 3, bagSize: 2 }, { units: 'imperial', length: 14.5, width: 6, depth: 2.5, bagSize: 1.5 }, { units: 'imperial', material: 'none', length: 31, width: 4.2, depth: 4, bagSize: 3 }],
      covers: (args) => args.area === undefined && args.bagSize !== undefined,
    },
  ],
  params: {
    units: { ...units, description: 'metric: metres with depth in cm, bags in litres; imperial: feet with depth in inches, bags in ft³.' },
    length: optNum('Bed length (m or ft).'),
    width: optNum('Bed width (m or ft).'),
    area: optNum('Or the area directly (m² or ft²).'),
    depth: num('Depth to spread (cm or in): mulch is usually 5 to 8 cm (2 to 3 in).'),
    material: { type: 'enum', values: ['mulch', 'compost', 'topsoil', 'sand', 'gravel', 'none'], default: 'mulch', description: 'For an approximate weight: mulch 0.4, compost 0.6, topsoil 1.3, sand and gravel 1.6 tonnes per m³; "none" leaves the weight out.' },
    bagSize: optNum('Size of one bag: litres (default 50) or ft³ (default 2).'),
  },
  run({ units: system, length, width, area, depth, material, bagSize }) {
    const metric = system === 'metric';
    positive('depth', depth);
    const surface = areaOf(length, width, area, 'bed') * (metric ? 1 : FT2);
    const m3 = surface * depth * (metric ? 0.01 : IN);
    const bag = bagSize ?? (metric ? 50 : 2);
    positive('bagSize', bag);
    const bagM3 = metric ? bag / 1000 : bag * FT3;
    const density = DENSITY[material];
    return out({
      cubicMetres: roundTo(m3, 3), cubicYards: roundTo(m3 / YD3, 3), cubicFeet: roundTo(m3 / FT3, 2), litres: roundTo(m3 * 1000, 0),
      bags: up(m3 / bagM3), bagSize: metric ? `${bag} L` : `${bag} ft3`,
      tonnes: density === undefined ? undefined : roundTo(m3 * density, 2),
      shortTons: density === undefined ? undefined : roundTo((m3 * density) / 0.90718474, 2),
      note: density === undefined
        ? 'Volume only. Loose material settles, so order 5 to 10% extra.'
        : `Weight assumes ${density} t/m³ for ${material}; suppliers' figures vary with moisture. Loose material settles, so order 5 to 10% extra.`,
    });
  },
};

// ----- roofing -----

export const roofing: Engine = {
  id: 'home-roofing',
  formula: [
    {
      title: 'Metres',
      when: { units: 'metric' },
      lines: ['roof = l × w × √(1 + (p ÷ 12)²)', 'total = roof × (1 + waste ÷ 100)', 'squares = total ÷ 9.290304', 'bundles = ceil(squares × b)'],
      where: { roof: 'the area of the roof', total: 'the area to buy for, with the extra', squares: 'the roofing squares', bundles: 'the bundles of shingles', l: 'the length of the footprint, overhang included', w: 'its width', p: 'the pitch, as inches of rise for every 12 of run', waste: 'the extra for cuts, ridges and hips, in percent', b: 'the bundles in one square' },
      assumes: ['The whole roof has one pitch, as a plain gable or hip roof has.', 'A square is 100 ft² of roof, which is 9.290304 m².', 'A part of a bundle is rounded up to a whole one.'],
      inputs: { l: 'length', w: 'width', p: 'pitch', waste: 'wastePercent', b: 'bundlesPerSquare' },
      results: { roof: 'roofArea', total: 'withWaste', squares: 'squares', bundles: 'bundles' },
      within: { roof: 0.005, total: 0.005, squares: 0.005 },
      cases: [{ length: 12, width: 9 }, { length: 10.4, width: 7.2, pitch: 8, wastePercent: 15 }, { length: 15, width: 8.5, pitch: 4 }],
    },
    {
      title: 'Feet',
      when: { units: 'imperial' },
      lines: ['roof = l × w × √(1 + (p ÷ 12)²)', 'total = roof × (1 + waste ÷ 100)', 'squares = total ÷ 100', 'bundles = ceil(squares × b)'],
      where: { roof: 'the area of the roof', total: 'the area to buy for, with the extra', squares: 'the roofing squares', bundles: 'the bundles of shingles', l: 'the length of the footprint, overhang included', w: 'its width', p: 'the pitch, as inches of rise for every 12 of run', waste: 'the extra for cuts, ridges and hips, in percent', b: 'the bundles in one square' },
      assumes: ['The whole roof has one pitch, as a plain gable or hip roof has.', 'A square is 100 ft² of roof.', 'A part of a bundle is rounded up to a whole one.'],
      inputs: { l: 'length', w: 'width', p: 'pitch', waste: 'wastePercent', b: 'bundlesPerSquare' },
      results: { roof: 'roofArea', total: 'withWaste', squares: 'squares', bundles: 'bundles' },
      within: { roof: 0.005, total: 0.005, squares: 0.005 },
      cases: [{ units: 'imperial', length: 40, width: 30 }, { units: 'imperial', length: 34.5, width: 26, pitch: 8, wastePercent: 15 }, { units: 'imperial', length: 52, width: 28, pitch: 4 }],
    },
  ],
  params: {
    units: { ...units, description: 'metric: metres and m²; imperial: feet and ft².' },
    length: num('Length of the building\'s footprint, including the overhang (m or ft).'),
    width: num('Width of the footprint, including the overhang (m or ft).'),
    pitch: num('Roof pitch as inches of rise per 12 of run, such as 6 for a 6/12 roof.', 6),
    wastePercent: num('Extra for cuts, ridges and hips, in percent: about 10 for a gable roof, 15 for a hip roof.', 10),
    bundlesPerSquare: num('Shingle bundles in a square (100 ft² of roof); 3 for most asphalt shingles.', 3),
  },
  run({ units: system, length, width, pitch, wastePercent, bundlesPerSquare }) {
    positive('length', length); positive('width', width);
    need(pitch >= 0 && pitch <= 36, '"pitch" must be from 0 to 36 (inches of rise per 12)');
    waste(wastePercent);
    positive('bundlesPerSquare', bundlesPerSquare);
    const metric = system === 'metric';
    const factor = Math.sqrt(1 + (pitch / 12) ** 2);
    const roof = length * width * factor;
    const total = roof * (1 + wastePercent / 100);
    const ft2 = metric ? total / FT2 : total;
    const squares = ft2 / 100;
    return areaOut({
      roofArea: roundTo(roof, 2), withWaste: roundTo(total, 2), areaUnit: metric ? 'm2' : 'ft2',
      pitchFactor: roundTo(factor, 4), angleDegrees: roundTo((Math.atan(pitch / 12) * 180) / Math.PI, 2),
      squares: roundTo(squares, 2), bundles: up(squares * bundlesPerSquare),
      note: 'Area = footprint × √(1 + (pitch/12)²), which holds for gable and hip roofs of one pitch. A square is 100 ft² (9.29 m²) of roof.',
    }, ['roofArea', 'withWaste'], metric ? 'm²' : 'ft²');
  },
};

// ----- roof pitch -----

export const roofPitch: Engine = {
  id: 'home-roof-pitch',
  formula: [
    {
      title: 'From rise and run',
      lines: ['angle = atan(m) × 180 ÷ π', 'slope = m × 100', 'factor = √(1 + m²)', 'm = rise ÷ run'],
      where: {
        angle: 'the angle of the roof in degrees', slope: 'the slope in percent', factor: 'the pitch factor: the length along the roof for each unit of run',
        m: 'the rise for one unit of run', rise: 'the vertical rise', run: 'the horizontal run it rises over, in the same unit',
      },
      assumes: [
        'The pitch is written as the rise for every 12 of run, so a rise of 6 over a run of 12 is 6/12.',
        'Given the angle instead, the rise for one unit of run is its tangent.',
        'The angle and the slope are rounded to two decimal places, and the factor to four.',
      ],
      inputs: { rise: 'rise', run: 'run' },
      results: { angle: 'angleDegrees', slope: 'percentSlope', factor: 'pitchFactor' },
      within: { angle: 0.005, slope: 0.005, factor: 0.00005 },
      cases: [{ rise: 6, run: 12 }, { rise: 4.5, run: 12 }, { rise: 1.35, run: 3.2 }],
      covers: (args) => args.rise !== undefined,
    },
    {
      title: 'Rafter length',
      lines: ['rafter = (span ÷ 2 + overhang) × √(1 + (rise ÷ run)²)', 'ridge = span ÷ 2 × rise ÷ run'],
      where: {
        rafter: 'the length of a rafter, from the middle of the ridge to the end of the overhang', ridge: 'the height of the ridge above the walls',
        span: 'the width of the building from wall to wall', overhang: 'the overhang past the wall, measured level', rise: 'the vertical rise', run: 'the horizontal run it rises over',
      },
      assumes: ['The ridge is over the middle of the building.', 'Both results are rounded to three decimal places.'],
      inputs: { span: 'span', overhang: 'overhang', rise: 'rise', run: 'run' },
      results: { rafter: 'rafterLength', ridge: 'ridgeHeight' },
      within: 0.0005,
      cases: [{ rise: 6, run: 12, span: 24, overhang: 1 }, { rise: 4.5, run: 12, span: 7.2, overhang: 0.45 }],
      covers: (args) => args.rise !== undefined && args.span !== undefined,
    },
  ],
  params: {
    rise: optNum('Vertical rise, in any unit.'),
    run: optNum('Horizontal run over which it rises, in the same unit (12 gives the usual x/12 pitch).'),
    angle: optNum('Or the roof angle in degrees, instead of rise and run.'),
    span: optNum('Building width from wall to wall (any unit), to get the rafter length.'),
    overhang: num('Horizontal overhang past the wall, in the same unit as span, added to the rafter.', 0),
  },
  run({ rise, run, angle, span, overhang }) {
    let slope: number;
    if (angle !== undefined) {
      need(rise === undefined && run === undefined, 'Give either "angle" or "rise" and "run", not both');
      need(angle >= 0 && angle < 90, '"angle" must be from 0 up to 90 degrees');
      slope = Math.tan((angle * Math.PI) / 180);
    } else {
      need(rise !== undefined && run !== undefined, 'Give "rise" and "run", or "angle"');
      need(rise >= 0, '"rise" must be 0 or greater');
      positive('run', run);
      slope = rise / run;
    }
    const factor = Math.sqrt(1 + slope * slope);
    let rafter: Record<string, number> = {};
    if (span !== undefined) {
      positive('span', span);
      need(overhang >= 0, '"overhang" must be 0 or greater');
      const runHalf = span / 2 + overhang;
      rafter = { rafterLength: roundTo(runHalf * factor, 3), ridgeHeight: roundTo((span / 2) * slope, 3) };
    }
    return out({
      pitch: `${roundTo(slope * 12, 2)}/12`, angleDegrees: roundTo((Math.atan(slope) * 180) / Math.PI, 2),
      percentSlope: roundTo(slope * 100, 2), ratio: `1:${slope === 0 ? '∞' : roundTo(1 / slope, 2)}`, pitchFactor: roundTo(factor, 4),
      ...rafter,
      note: span === undefined ? undefined : 'Rafter length runs along the slope from the ridge centre to the end of the overhang; take off half the ridge board\'s thickness when cutting.',
    });
  },
};

// ----- drywall -----

const SHEETS: Record<string, [number, number, boolean]> = {
  '4x8': [4, 8, false], '4x10': [4, 10, false], '4x12': [4, 12, false],
  '1200x2400': [1.2, 2.4, true], '1200x2700': [1.2, 2.7, true], '1200x3000': [1.2, 3.0, true],
};

export const drywall: Engine = {
  id: 'home-drywall',
  formula: [
    {
      title: 'Metres, with 1200 × 2400 mm boards',
      when: { units: 'metric', sheet: '1200x2400' },
      lines: ['board = 2 × (L + W) × H − 1.9 × doors − 1.5 × windows', 'sheets = ceil(board × (1 + waste ÷ 100) ÷ 2.88)'],
      where: { board: 'the area to board', sheets: 'the number of sheets', L: 'the length of the room', W: 'the width of the room', H: 'the height of the walls', doors: 'the number of doors', windows: 'the number of windows', waste: 'the extra for cuts, in percent' },
      assumes: [
        'A door is taken as 1.9 m² and a window as 1.5 m².',
        'A 1200 × 2400 mm board covers 2.88 m²; another size puts its own area in its place.',
        'Boarding the ceiling adds L × W to the area, and a part of a board is rounded up to a whole one.',
      ],
      inputs: { L: 'roomLength', W: 'roomWidth', H: 'wallHeight', doors: 'doors', windows: 'windows', waste: 'wastePercent' },
      results: { board: 'boardArea', sheets: 'sheets' },
      within: { board: 0.005 },
      cases: [{ roomLength: 4.2, roomWidth: 3.5, wallHeight: 2.4, doors: 1, windows: 1, sheet: '1200x2400' }, { roomLength: 5.6, roomWidth: 3.1, wallHeight: 2.7, doors: 2, sheet: '1200x2400', wastePercent: 12 }],
      covers: (args) => args.roomLength !== undefined && !args.includeCeiling,
    },
    {
      title: 'Feet, with 4 × 8 ft sheets',
      when: { units: 'imperial', sheet: '4x8' },
      lines: ['board = 2 × (L + W) × H − 20 × doors − 15 × windows', 'sheets = ceil(board × (1 + waste ÷ 100) ÷ 32)'],
      where: { board: 'the area to board', sheets: 'the number of sheets', L: 'the length of the room', W: 'the width of the room', H: 'the height of the walls', doors: 'the number of doors', windows: 'the number of windows', waste: 'the extra for cuts, in percent' },
      assumes: [
        'A door is taken as 20 ft² and a window as 15 ft².',
        'A 4 × 8 ft sheet covers 32 ft²; another size puts its own area in its place.',
        'Boarding the ceiling adds L × W to the area, and a part of a sheet is rounded up to a whole one.',
      ],
      inputs: { L: 'roomLength', W: 'roomWidth', H: 'wallHeight', doors: 'doors', windows: 'windows', waste: 'wastePercent' },
      results: { board: 'boardArea', sheets: 'sheets' },
      within: { board: 0.005 },
      cases: [{ units: 'imperial', roomLength: 12, roomWidth: 10, wallHeight: 8, doors: 1, windows: 1 }, { units: 'imperial', roomLength: 15.5, roomWidth: 11, wallHeight: 9, doors: 2, wastePercent: 12 }],
      covers: (args) => args.roomLength !== undefined && !args.includeCeiling,
    },
  ],
  params: {
    units: { ...units, description: 'metric: metres; imperial: feet.' },
    roomLength: optNum('Room length (m or ft); with roomWidth and wallHeight, the four walls are measured.'),
    roomWidth: optNum('Room width (m or ft).'),
    wallHeight: optNum('Wall height (m or ft).'),
    wallArea: optNum('Or the area to cover directly (m² or ft²), instead of room sizes.'),
    includeCeiling: { type: 'boolean', default: false, description: 'Board the ceiling too (room sizes only).' },
    doors: num('Doors to leave out, each taken as 1.9 m² (20 ft²).', 0),
    windows: num('Windows to leave out, each taken as 1.5 m² (15 ft²).', 0),
    sheet: { type: 'enum', values: Object.keys(SHEETS), default: '4x8', description: 'Sheet size: 4x8, 4x10 or 4x12 feet, or 1200x2400, 1200x2700 or 1200x3000 mm.', valueLabels: Object.fromEntries(Object.entries(SHEETS).map(([key, [width, height, metric]]) => [key, metric ? `${Math.round(width * 1000)} × ${Math.round(height * 1000)} mm` : `${width} × ${height} ft`])), hint: 'Sheet size.' },
    wastePercent: num('Extra for cuts, in percent.', 10),
  },
  run({ units: system, roomLength, roomWidth, wallHeight, wallArea, includeCeiling, doors, windows, sheet, wastePercent }) {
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
    wholeAtLeast('doors', doors, 0); wholeAtLeast('windows', windows, 0);
    waste(wastePercent);
    const net = area - doors * (metric ? 1.9 : 20) - windows * (metric ? 1.5 : 15);
    need(net > 0, 'The doors and windows cover all of the area; check the sizes');
    const [w, h, sheetMetric] = SHEETS[sheet]!;
    const sheetArea = w * h * (sheetMetric === metric ? 1 : sheetMetric ? 1 / FT2 : FT2);
    const sheets = up((net * (1 + wastePercent / 100)) / sheetArea);
    // About one screw per ft² of board (10.8 per m²). USG's wood-framing guide (SA924) and IRC table
    // R702.3.5 space screws 16 in apart on walls with studs 16 in apart (28 on a 4 × 8 sheet); the
    // rule of thumb adds a few for edges and misses, and ceilings (12 in apart) take a few more.
    const perSheet = Math.round(w * h * (sheetMetric ? 1 / FT2 : 1));
    return areaOut({
      boardArea: roundTo(net, 2), areaUnit: metric ? 'm2' : 'ft2', sheets, sheetSize: sheet,
      screws: sheets * perSheet,
      note: `Includes ${wastePercent}% extra. ${metric
        ? `Screws assume about 11 per m² of board (${perSheet} a ${sheet.replace('x', ' × ')} mm board), enough for walls on studs at 400 or 600 mm centres.`
        : `Screws assume about one per square foot of board (${perSheet} a ${sheet.replace('x', ' × ')} ft sheet), the usual count on 16-inch studs.`}`,
    }, ['boardArea'], metric ? 'm²' : 'ft²');
  },
};

// ----- wallpaper -----

export const wallpaper: Engine = {
  id: 'home-wallpaper',
  formula: [
    {
      title: 'Metric units',
      when: { units: 'metric' },
      lines: ['rolls = ceil(strips ÷ each) + spare', 'strips = ceil(P × 100 ÷ rw)', 'each = floor(rl × 100 ÷ drop)', 'drop = H × 100 + 10', 'P = 2 × (L + W)'],
      where: { rolls: 'the rolls to buy', strips: 'the strips of paper needed', each: 'the strips one roll gives', drop: 'the length of one strip in centimetres', P: 'the distance round the room in metres', spare: 'the spare rolls added', rw: 'the width of a roll in centimetres', rl: 'the length of a roll in metres', H: 'the height to paper in metres', L: 'the length of the room in metres', W: 'the width of the room in metres' },
      assumes: [
        'Each strip is the height plus 10 cm for trimming; with a pattern it is rounded up to whole repeats.',
        'A roll is 53 cm wide and 10.05 m long unless other sizes are given.',
        'Doors and windows are not taken off.',
      ],
      inputs: { spare: 'extraRolls', rw: 'rollWidth', rl: 'rollLength', H: 'wallHeight', L: 'roomLength', W: 'roomWidth' },
      results: { rolls: 'rolls', strips: 'strips', each: 'stripsPerRoll', drop: 'dropLength' },
      within: { drop: 0.05 },
      cases: [{ roomLength: 4, roomWidth: 3, wallHeight: 2.4, rollWidth: 53, rollLength: 10.05 }, { roomLength: 5.3, roomWidth: 3.6, wallHeight: 2.65, rollWidth: 52, rollLength: 10, extraRolls: 2 }, { roomLength: 3.2, roomWidth: 2.9, wallHeight: 2.3, rollWidth: 70, rollLength: 8.2, extraRolls: 0 }],
      covers: (args) => args.roomLength !== undefined && args.rollWidth !== undefined && args.rollLength !== undefined && args.patternRepeat === 0,
    },
    {
      title: 'Feet and inches',
      when: { units: 'imperial' },
      lines: ['rolls = ceil(strips ÷ each) + spare', 'strips = ceil(P × 12 ÷ rw)', 'each = floor(rl × 12 ÷ drop)', 'drop = H × 12 + 4', 'P = 2 × (L + W)'],
      where: { rolls: 'the rolls to buy', strips: 'the strips of paper needed', each: 'the strips one roll gives', drop: 'the length of one strip in inches', P: 'the distance round the room in feet', spare: 'the spare rolls added', rw: 'the width of a roll in inches', rl: 'the length of a roll in feet', H: 'the height to paper in feet', L: 'the length of the room in feet', W: 'the width of the room in feet' },
      assumes: [
        'Each strip is the height plus 4 in for trimming; with a pattern it is rounded up to whole repeats.',
        'A roll is 20.5 in wide and 33 ft long (a US double roll) unless other sizes are given.',
        'Doors and windows are not taken off.',
      ],
      inputs: { spare: 'extraRolls', rw: 'rollWidth', rl: 'rollLength', H: 'wallHeight', L: 'roomLength', W: 'roomWidth' },
      results: { rolls: 'rolls', strips: 'strips', each: 'stripsPerRoll', drop: 'dropLength' },
      within: { drop: 0.05 },
      cases: [{ units: 'imperial', roomLength: 13, roomWidth: 10, wallHeight: 8, rollWidth: 20.5, rollLength: 33 }, { units: 'imperial', roomLength: 16.5, roomWidth: 11.5, wallHeight: 9, rollWidth: 27, rollLength: 27, extraRolls: 2 }, { units: 'imperial', roomLength: 10, roomWidth: 9.5, wallHeight: 7.5, rollWidth: 20.5, rollLength: 16.5, extraRolls: 0 }],
      covers: (args) => args.roomLength !== undefined && args.rollWidth !== undefined && args.rollLength !== undefined && args.patternRepeat === 0,
    },
  ],
  params: {
    units: { ...units, description: 'metric: walls in metres, roll width and repeat in cm, roll length in metres; imperial: walls in feet, roll width and repeat in inches, roll length in feet.' },
    roomLength: optNum('Room length (m or ft); with roomWidth, papers all four walls.'),
    roomWidth: optNum('Room width (m or ft).'),
    wallWidth: optNum('Or the total width of the walls to paper (m or ft).'),
    wallHeight: num('Height to paper, floor or skirting to ceiling (m or ft).'),
    rollWidth: optNum('Roll width: default 53 cm (a standard European roll) or 20.5 in (a US roll).'),
    rollLength: optNum('Roll length: default 10.05 m (a European roll) or 33 ft (a US double roll; a single roll is 16.5 ft).'),
    patternRepeat: num('Pattern repeat (cm or in); 0 for a plain or random-match paper.', 0),
    extraRolls: num('Spare rolls to add for mistakes and later repairs.', 1),
  },
  run({ units: system, roomLength, roomWidth, wallWidth, wallHeight, rollWidth, rollLength, patternRepeat, extraRolls }) {
    const metric = system === 'metric';
    let around: number;
    if (wallWidth !== undefined) {
      need(roomLength === undefined && roomWidth === undefined, 'Give either "wallWidth" or "roomLength" and "roomWidth", not both');
      positive('wallWidth', wallWidth);
      around = wallWidth;
    } else {
      need(roomLength !== undefined && roomWidth !== undefined, 'Give "roomLength" and "roomWidth", or "wallWidth"');
      positive('roomLength', roomLength); positive('roomWidth', roomWidth);
      around = 2 * (roomLength + roomWidth);
    }
    positive('wallHeight', wallHeight);
    need(patternRepeat >= 0, '"patternRepeat" must be 0 or greater');
    wholeAtLeast('extraRolls', extraRolls, 0);
    // Work in the small unit: cm or inches.
    const big = metric ? 100 : 12;
    const width = rollWidth ?? (metric ? 53 : 20.5);
    const length = (rollLength ?? (metric ? 10.05 : 33)) * big;
    positive('rollWidth', width); positive('rollLength', length);
    const trim = metric ? 10 : 4; // 5 cm (2 in) at top and bottom
    const plain = wallHeight * big + trim;
    const drop = patternRepeat > 0 ? ceilUp(plain / patternRepeat) * patternRepeat : plain;
    const perRoll = Math.floor(length / drop + 1e-9);
    need(perRoll >= 1, 'One drop is longer than a roll; check the wall height and roll length');
    const strips = up((around * big) / width);
    const rolls = up(strips / perRoll);
    const small = metric ? 'cm' : 'in';
    return out({
      rolls: rolls + extraRolls, rollsWithoutSpare: rolls, strips, stripsPerRoll: perRoll, dropLength: `${roundTo(drop, 1)} ${small}`,
      note: `Each drop is the wall height plus ${trim} ${small} for trimming${patternRepeat > 0 ? `, rounded up to whole pattern repeats of ${patternRepeat} ${small}` : ''}. Doors and windows are not taken off: the paper around them is mostly offcuts. Buy every roll from the same batch number.${!metric && rollLength === undefined ? ' Rolls are 33 ft US double rolls; if the shop prices single rolls (16.5 ft), you need twice as many singles.' : ''}`,
    });
  },
};

// ----- bricks and blocks -----

// Length, height and depth in mm, and the usual mortar joint.
const UNITS_MM: Record<string, { size: [number, number, number]; joint: number; label: string }> = {
  'uk-brick': { size: [215, 65, 102.5], joint: 10, label: 'UK brick 215 × 102.5 × 65 mm' },
  'us-modular-brick': { size: [193.7, 57.2, 92.1], joint: 9.5, label: 'US modular brick 7 5/8 × 3 5/8 × 2 1/4 in' },
  'us-standard-brick': { size: [203.2, 57.2, 92.1], joint: 9.5, label: 'US standard brick 8 × 3 5/8 × 2 1/4 in' },
  'block-440x215': { size: [440, 215, 100], joint: 10, label: 'concrete block 440 × 215 × 100 mm' },
  'cmu-8x8x16': { size: [397, 194, 194], joint: 9.5, label: 'CMU block 8 × 8 × 16 in (15 5/8 × 7 5/8 × 7 5/8 actual)' },
};

export const bricks: Engine = {
  id: 'home-bricks',
  formula: {
    title: 'UK bricks, with the wall in metres',
    when: { units: 'metric', unit: 'uk-brick' },
    lines: ['bricks = ceil(n × (1 + waste ÷ 100))', 'n = A × leaves ÷ (0.225 × 0.075)', 'A = L × H − openings'],
    where: {
      bricks: 'the bricks to buy', n: 'the bricks in the wall', A: 'the area of the wall face in square metres', leaves: 'the thickness of the wall, in bricks',
      waste: 'the extra for breakage and cuts, in percent', L: 'the length of the wall in metres', H: 'its height in metres', openings: 'the area of doors and windows, in square metres',
    },
    assumes: [
      'A UK brick is 215 × 65 mm on its face; with a 10 mm mortar joint it takes up 225 × 75 mm of wall.',
      'Another brick or block puts its own face and joint in place of 0.225 × 0.075.',
      'A wall in feet is turned into square metres first, and a part of a brick is rounded up to a whole one.',
    ],
    inputs: { L: 'wallLength', H: 'wallHeight', openings: 'openingsArea', leaves: 'leaves', waste: 'wastePercent' },
    results: { bricks: 'bricks', A: 'wallArea' },
    within: { A: 0.0005 },
    cases: [{ wallLength: 5, wallHeight: 2 }, { wallLength: 7.4, wallHeight: 1.8, openingsArea: 1.9, wastePercent: 8 }, { wallLength: 3.6, wallHeight: 2.4, leaves: 2 }],
  },
  params: {
    units: { ...units, description: 'metric: wall in metres; imperial: wall in feet.' },
    wallLength: num('Wall length (m or ft).'),
    wallHeight: num('Wall height (m or ft).'),
    unit: { type: 'enum', values: Object.keys(UNITS_MM), default: 'uk-brick', description: 'Brick or block size: uk-brick (215 × 65 mm face), us-modular-brick, us-standard-brick, block-440x215 or cmu-8x8x16.', valueLabels: Object.fromEntries(Object.entries(UNITS_MM).map(([key, { label }]) => [key, capitalised(label)])), hint: 'Brick or block size.' },
    leaves: num('Thickness in bricks: 1 for a single skin (half-brick wall), 2 for a double (one-brick) wall.', 1),
    openingsArea: num('Area of doors and windows to leave out (m² or ft²).', 0),
    wastePercent: num('Extra for breakage and cuts, in percent.', 5),
  },
  run({ units: system, wallLength, wallHeight, unit, leaves, openingsArea, wastePercent }) {
    positive('wallLength', wallLength); positive('wallHeight', wallHeight);
    wholeAtLeast('leaves', leaves, 1);
    need(leaves <= 4, '"leaves" must be at most 4');
    need(openingsArea >= 0, '"openingsArea" must be 0 or greater');
    waste(wastePercent);
    const metric = system === 'metric';
    const face = (wallLength * wallHeight - openingsArea) * (metric ? 1 : FT2);
    need(face > 0, 'The openings cover the whole wall; check the sizes');
    const spec = UNITS_MM[unit]!;
    const [l, h, d] = spec.size.map((mm) => mm / 1000) as [number, number, number];
    const j = spec.joint / 1000;
    const perM2 = 1 / ((l + j) * (h + j));
    const count = face * perM2 * leaves;
    // Mortar: the wall's volume less the bricks' own volume, with a 10 mm collar joint between leaves.
    const wallVolume = face * (d * leaves + j * (leaves - 1));
    const mortar = wallVolume - count * l * h * d;
    return out({
      bricks: up(count * (1 + wastePercent / 100)), withoutWaste: up(count),
      perSquareMetre: roundTo(perM2, 2), perSquareFoot: roundTo(perM2 * FT2, 2),
      wallArea: metric ? `${roundTo(face, 3)} m2` : `${roundTo(face / FT2, 2)} ft2`,
      mortarCubicMetres: roundTo(mortar, 3), mortarCubicFeet: roundTo(mortar / FT3, 2),
      size: spec.label, joint: `${spec.joint} mm`,
      note: 'Mortar is the wet volume of the joints with no allowance for waste; add 15 to 20% when ordering.',
    });
  },
};

// ----- fence -----

export const fence: Engine = {
  id: 'home-fence',
  formula: [
    {
      title: 'Posts, sections and rails',
      lines: ['posts = sections + 1 + gates', 'sections = ceil(L ÷ spacing)', 'rails = sections × r'],
      where: { posts: 'the number of posts', sections: 'the number of sections between posts', rails: 'the number of rails', gates: 'the number of gates', L: 'the length of the fence', spacing: 'the distance between post centres, in the same unit', r: 'the rails in each section' },
      assumes: [
        'The fence is one straight run: add a post for every corner.',
        'Each gate adds one post, and the posts are 2.4 m or 8 ft apart unless another spacing is given.',
      ],
      inputs: { L: 'length', spacing: 'postSpacing', gates: 'gates', r: 'railsPerSection' },
      results: { posts: 'posts', sections: 'sections', rails: 'rails' },
      cases: [{ length: 30, postSpacing: 2.4 }, { length: 47.5, postSpacing: 1.8, gates: 2, railsPerSection: 3 }, { units: 'imperial', length: 120, postSpacing: 7, gates: 1 }],
      covers: (args) => args.postSpacing !== undefined,
    },
    {
      title: 'Pickets, with the fence in metres',
      when: { units: 'metric' },
      lines: ['pickets = ceil(L × 100 ÷ (pw + gap))'],
      where: { pickets: 'the number of pickets or boards', L: 'the length of the fence in metres', pw: 'the width of a picket in centimetres', gap: 'the gap between pickets in centimetres' },
      inputs: { L: 'length', pw: 'picketWidth', gap: 'picketGap' },
      results: { pickets: 'pickets' },
      cases: [{ length: 30, picketWidth: 9, picketGap: 2 }, { length: 18.4, picketWidth: 12 }, { length: 7.25, picketWidth: 7, picketGap: 4.5 }],
      covers: (args) => args.picketWidth !== undefined,
    },
    {
      title: 'Pickets, with the fence in feet',
      when: { units: 'imperial' },
      lines: ['pickets = ceil(L × 12 ÷ (pw + gap))'],
      where: { pickets: 'the number of pickets or boards', L: 'the length of the fence in feet', pw: 'the width of a picket in inches', gap: 'the gap between pickets in inches' },
      inputs: { L: 'length', pw: 'picketWidth', gap: 'picketGap' },
      results: { pickets: 'pickets' },
      cases: [{ units: 'imperial', length: 100, picketWidth: 3.5, picketGap: 1.25 }, { units: 'imperial', length: 64, picketWidth: 5.5 }, { units: 'imperial', length: 23.5, picketWidth: 2.75, picketGap: 2 }],
      covers: (args) => args.picketWidth !== undefined,
    },
  ],
  params: {
    units: { ...units, description: 'metric: length and post spacing in metres, pickets in cm; imperial: feet, pickets in inches.' },
    length: num('Total fence length (m or ft).'),
    postSpacing: optNum('Distance between post centres: default 2.4 m or 8 ft.'),
    railsPerSection: num('Horizontal rails in each section: 2 for fences up to about 1.2 m (4 ft), 3 above.', 2),
    picketWidth: optNum('Picket or board width (cm or in), to count pickets.'),
    picketGap: num('Gap between pickets (cm or in); 0 for a closed board fence.', 0),
    gates: num('Gates in the run; each adds one post, as a gate needs a post on both sides.', 0),
  },
  run({ units: system, length, postSpacing, railsPerSection, picketWidth, picketGap, gates }) {
    const metric = system === 'metric';
    positive('length', length);
    const spacing = postSpacing ?? (metric ? 2.4 : 8);
    positive('postSpacing', spacing);
    wholeAtLeast('railsPerSection', railsPerSection, 1);
    wholeAtLeast('gates', gates, 0);
    need(picketGap >= 0, '"picketGap" must be 0 or greater');
    const sections = up(length / spacing);
    const posts = sections + 1 + gates;
    let pickets: number | undefined;
    if (picketWidth !== undefined) {
      positive('picketWidth', picketWidth);
      pickets = up((length * (metric ? 100 : 12)) / (picketWidth + picketGap));
    }
    return out({
      posts, sections, rails: sections * railsPerSection, pickets,
      sectionLength: roundTo(length / sections, 3),
      note: 'For a straight run. Add a post for every corner, and allow a third of each post\'s length in the ground.',
    });
  },
};

// ----- deck -----

export const deck: Engine = {
  id: 'home-deck',
  formula: [
    {
      title: 'Metric units',
      when: { units: 'metric' },
      lines: ['boards = ceil(rows × L × (1 + waste ÷ 100) ÷ bl)', 'rows = ceil(W ÷ (bw ÷ 100 + g ÷ 1000))', 'joists = ceil(L ÷ (js ÷ 100)) + 1', 'screws = rows × joists × 2'],
      where: { boards: 'the boards to buy', rows: 'the rows of boards across the deck', joists: 'the number of joists', screws: 'the number of screws', L: 'the length of the deck, the way the boards run, in metres', W: 'the width of the deck in metres', waste: 'the extra for cuts and end joints, in percent', bl: 'the length of the boards you buy, in metres', bw: 'the width of a board in centimetres', g: 'the gap between boards in millimetres', js: 'the distance between joist centres in centimetres' },
      assumes: ['Joists run across the boards, with one at each end.', 'Every board takes two screws at every joist.', 'Parts of a board and of a row are rounded up to whole ones.'],
      inputs: { L: 'length', W: 'width', waste: 'wastePercent', bl: 'boardLength', bw: 'boardWidth', g: 'gap', js: 'joistSpacing' },
      results: { boards: 'boards', rows: 'boardRows', joists: 'joists', screws: 'screws' },
      cases: [{ length: 4, width: 3, boardWidth: 14, gap: 5, boardLength: 3.6, joistSpacing: 40 }, { length: 5.3, width: 3.7, boardWidth: 12, gap: 6, boardLength: 4.2, joistSpacing: 45, wastePercent: 12 }, { length: 2.9, width: 2.2, boardWidth: 9.5, gap: 4, boardLength: 3, joistSpacing: 35 }],
      covers: (args) => args.boardWidth !== undefined && args.gap !== undefined && args.boardLength !== undefined && args.joistSpacing !== undefined,
    },
    {
      title: 'Feet and inches',
      when: { units: 'imperial' },
      lines: ['boards = ceil(rows × L × (1 + waste ÷ 100) ÷ bl)', 'rows = ceil(W × 12 ÷ (bw + g))', 'joists = ceil(L × 12 ÷ js) + 1', 'screws = rows × joists × 2'],
      where: { boards: 'the boards to buy', rows: 'the rows of boards across the deck', joists: 'the number of joists', screws: 'the number of screws', L: 'the length of the deck, the way the boards run, in feet', W: 'the width of the deck in feet', waste: 'the extra for cuts and end joints, in percent', bl: 'the length of the boards you buy, in feet', bw: 'the width of a board in inches', g: 'the gap between boards in inches', js: 'the distance between joist centres in inches' },
      assumes: ['Joists run across the boards, with one at each end.', 'Every board takes two screws at every joist.', 'Parts of a board and of a row are rounded up to whole ones.'],
      inputs: { L: 'length', W: 'width', waste: 'wastePercent', bl: 'boardLength', bw: 'boardWidth', g: 'gap', js: 'joistSpacing' },
      results: { boards: 'boards', rows: 'boardRows', joists: 'joists', screws: 'screws' },
      cases: [{ units: 'imperial', length: 14, width: 10, boardWidth: 5.5, gap: 0.1875, boardLength: 12, joistSpacing: 16 }, { units: 'imperial', length: 17.5, width: 11.5, boardWidth: 3.5, gap: 0.125, boardLength: 16, joistSpacing: 12, wastePercent: 12 }, { units: 'imperial', length: 9, width: 7.25, boardWidth: 5.5, gap: 0.25, boardLength: 10, joistSpacing: 24 }],
      covers: (args) => args.boardWidth !== undefined && args.gap !== undefined && args.boardLength !== undefined && args.joistSpacing !== undefined,
    },
  ],
  params: {
    units: { ...units, description: 'metric: deck in metres, board width and joist spacing in cm, gap in mm, board length in metres; imperial: feet, inches, inches and feet.' },
    length: num('Deck length, the direction the boards run (m or ft).'),
    width: num('Deck width, across the boards (m or ft).'),
    boardWidth: optNum('Board width: default 14 cm or 5.5 in (a 5/4 × 6 or 2 × 6 board).'),
    gap: optNum('Gap between boards: default 5 mm or 0.1875 in (3/16).'),
    boardLength: optNum('Length of the boards you buy: default 3.6 m or 12 ft.'),
    joistSpacing: optNum('Joist centres: default 40 cm or 16 in.'),
    wastePercent: num('Extra for cuts and end joints, in percent.', 10),
  },
  run({ units: system, length, width, boardWidth, gap, boardLength, joistSpacing, wastePercent }) {
    const metric = system === 'metric';
    positive('length', length); positive('width', width);
    waste(wastePercent);
    // Everything in metres.
    const big = metric ? 1 : FT;
    const bw = (boardWidth ?? (metric ? 14 : 5.5)) * (metric ? 0.01 : IN);
    const g = (gap ?? (metric ? 5 : 0.1875)) * (metric ? 0.001 : IN);
    const bl = (boardLength ?? (metric ? 3.6 : 12)) * big;
    const js = (joistSpacing ?? (metric ? 40 : 16)) * (metric ? 0.01 : IN);
    for (const [name, v] of Object.entries({ boardWidth: bw, boardLength: bl, joistSpacing: js })) positive(name, v);
    need(g >= 0, '"gap" must be 0 or greater');
    const L = length * big;
    const W = width * big;
    const rows = up(W / (bw + g));
    const run = rows * L;
    const boards = up((run * (1 + wastePercent / 100)) / bl);
    const joists = up(L / js) + 1;
    return out({
      boards, boardRows: rows, linearLength: metric ? `${roundTo(run, 2)} m` : `${roundTo(run / FT, 2)} ft`,
      joists, joistLength: metric ? `${roundTo(W, 3)} m` : `${roundTo(W / FT, 2)} ft`,
      screws: rows * joists * 2, deckArea: metric ? `${roundTo(L * W, 2)} m2` : `${roundTo((L * W) / FT2, 2)} ft2`,
      note: 'Joists run across the boards at the spacing given, with one at each end; screws are two per board at every joist. Check joist sizes and spans against your local code.',
    });
  },
};

// ----- stairs -----

export const stairs: Engine = {
  id: 'home-stairs',
  formula: {
    lines: ['risers = ceil(rise ÷ max)', 'riser = rise ÷ risers', 'treads = risers − 1', 'run = treads × going', 'angle = atan(riser ÷ going) × 180 ÷ π'],
    where: {
      risers: 'the number of risers (steps up)', riser: 'the height of each riser', treads: 'the number of treads', run: 'the length of the stair along the floor', angle: 'the pitch of the stair in degrees',
      rise: 'the height from floor to floor', max: 'the tallest riser allowed', going: 'the depth of each tread',
    },
    assumes: [
      'Every riser is the same height, and none is taller than the limit.',
      'The upper floor is the last step, so there is one tread fewer than there are risers.',
      'Unless given, the tallest riser is 190 mm or 7.75 in, and the going 250 mm or 10 in.',
      'The riser is rounded to two decimal places, and the run and the angle to one.',
    ],
    inputs: { rise: 'totalRise', max: 'maxRiser', going: 'tread' },
    results: { risers: 'risers', riser: 'riserHeight', treads: 'treads', run: 'totalRun', angle: 'angleDegrees' },
    within: { riser: 0.005, run: 0.05, angle: 0.05 },
    cases: [{ totalRise: 2600, maxRiser: 190, tread: 250 }, { totalRise: 2845, maxRiser: 220, tread: 235 }, { units: 'in', totalRise: 108, maxRiser: 7.75, tread: 10 }, { units: 'in', totalRise: 96.5, maxRiser: 7.5, tread: 11 }],
    covers: (args) => args.maxRiser !== undefined && args.tread !== undefined,
  },
  params: {
    units: { type: 'enum', values: ['mm', 'in'], default: 'mm', description: 'Unit for every length.' },
    totalRise: num('Height from finished floor to finished floor (mm or in).'),
    maxRiser: optNum('Tallest step allowed: default 190 mm or 7.75 in (the US IRC limit; the UK limit for a private stair is 220 mm).'),
    tread: optNum('Tread depth, the going (mm or in): default 250 mm or 10 in.'),
  },
  run({ units: unit, totalRise, maxRiser, tread }) {
    const mm = unit === 'mm';
    positive('totalRise', totalRise);
    const limit = maxRiser ?? (mm ? 190 : 7.75);
    const going = tread ?? (mm ? 250 : 10);
    positive('maxRiser', limit); positive('tread', going);
    const risers = up(totalRise / limit);
    need(risers >= 2, 'That rise is one step or less; there is no stair to work out');
    const riser = totalRise / risers;
    const treads = risers - 1;
    const run = treads * going;
    const toMm = mm ? 1 : 25.4;
    const rMm = riser * toMm;
    const gMm = going * toMm;
    const angle = (Math.atan(riser / going) * 180) / Math.PI;
    const twoRG = 2 * rMm + gMm;
    const checks = [
      `2 × riser + going = ${roundTo(twoRG, 1)} mm (${twoRG >= 550 && twoRG <= 700 ? 'within' : 'outside'} the 550 to 700 mm comfort rule of UK Approved Document K)`,
      `pitch ${roundTo(angle, 1)}° (${angle <= 42 ? 'at or under' : 'over'} the 42° UK limit for a private stair)`,
      `riser ${roundTo(rMm / 25.4, 3)} in (${rMm <= 196.85 + 1e-9 ? 'within' : 'over'} the 7.75 in US IRC limit) and tread ${roundTo(gMm / 25.4, 2)} in (${gMm >= 254 - 1e-9 ? 'meets' : 'under'} the 10 in IRC minimum)`,
    ];
    const u = mm ? 'mm' : 'in';
    return out({
      risers, riserHeight: `${roundTo(riser, 2)} ${u}`, treads, treadDepth: `${roundTo(going, 2)} ${u}`,
      totalRun: `${roundTo(run, 1)} ${u}`, angleDegrees: roundTo(angle, 1),
      pitchLineLength: `${roundTo(Math.hypot(totalRise, run), 1)} ${u}`,
      checks,
      note: 'Treads are one fewer than risers, as the upper floor is the last step. The pitch line runs from the bottom nosing to the top floor; cut stringers longer than that. Nosings and local rules change the numbers, so check with your building control.',
    });
  },
};

// ----- board feet -----

export const boardFeet: Engine = {
  id: 'home-board-feet',
  formula: {
    lines: ['BF = T × W × L ÷ 12 × n', 'each = T × W × L ÷ 12'],
    where: { BF: 'the board feet in all', each: 'the board feet in one piece', T: 'the thickness in inches', W: 'the width in inches', L: 'the length in feet', n: 'the number of pieces' },
    assumes: ['A board foot is 144 cubic inches: a board 1 inch thick, 12 inches wide and 1 foot long.', 'Both results are rounded to four decimal places.'],
    inputs: { T: 'thickness', W: 'width', L: 'length', n: 'quantity' },
    results: { BF: 'boardFeet', each: 'boardFeetEach' },
    within: 0.00005,
    cases: [{ thickness: 2, width: 6, length: 8, quantity: 10 }, { thickness: 1.25, width: 5.5, length: 12 }, { thickness: 0.75, width: 9.25, length: 6.5, quantity: 4 }],
  },
  params: {
    thickness: num('Thickness in inches (nominal, as lumber is sold, or actual).'),
    width: num('Width in inches.'),
    length: num('Length in feet.'),
    quantity: num('Number of pieces.', 1),
    pricePerBoardFoot: optNum('Price of one board foot, for a total.'),
  },
  run({ thickness, width, length, quantity, pricePerBoardFoot }) {
    positive('thickness', thickness); positive('width', width); positive('length', length);
    wholeAtLeast('quantity', quantity, 1);
    if (pricePerBoardFoot !== undefined) nonNegative('pricePerBoardFoot', pricePerBoardFoot);
    const each = (thickness * width * length) / 12;
    const total = each * quantity;
    return moneyOut({
      boardFeetEach: roundTo(each, 4), boardFeet: roundTo(total, 4),
      cubicMetres: roundTo(total * 144 * IN ** 3, 5),
      cost: pricePerBoardFoot === undefined ? undefined : cents(total * pricePerBoardFoot, 'cost'),
      note: 'A board foot is 144 cubic inches: thickness (in) × width (in) × length (ft) / 12.',
    });
  },
};
