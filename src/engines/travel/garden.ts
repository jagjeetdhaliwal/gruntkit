// How many plants fit in a bed at a given spacing, on a square grid or staggered rows.
import type { Engine } from '../../registry.ts';
import { need, num, out, positive, roundTo } from '../calc/util.ts';

const TO_CM: Record<string, number> = { cm: 1, m: 100, in: 2.54, ft: 30.48 };

export const plantSpacing: Engine = {
  id: 'garden-plant-spacing',
  formula: [
    {
      title: 'Rows and columns',
      when: { layout: 'square' },
      lines: ['plants = rows × each', 'rows = floor((W − s) ÷ s) + 1', 'each = floor((L − s) ÷ s) + 1', 'density = plants ÷ (L × W ÷ 10000)'],
      where: {
        plants: 'the number of plants', rows: 'the number of rows', each: 'the plants in a row', density: 'the plants for each square metre of bed',
        L: 'the length of the bed in centimetres', W: 'the width of the bed in centimetres', s: 'the distance between plants in centimetres',
      },
      assumes: ['Plants keep half a space from each edge of the bed.', 'Other units are turned into centimetres first: an inch is 2.54 cm.'],
      inputs: { L: 'length', W: 'width', s: 'spacing' },
      results: { plants: 'plants', rows: 'rows', each: 'perRow', density: 'perSquareMetre' },
      within: { density: 0.005 },
      cases: [{ length: 240, width: 120, spacing: 30 }, { length: 365, width: 95, spacing: 22 }, { length: 180, width: 150, spacing: 45 }],
      covers: (args) => args.bedUnit === 'cm' && args.spacingUnit === 'cm',
    },
    {
      title: 'Staggered rows',
      when: { layout: 'triangular' },
      lines: [
        'plants = ceil(rows ÷ 2) × long + floor(rows ÷ 2) × short',
        'rows = floor((W − s) ÷ (s × √(3) ÷ 2)) + 1',
        'long = floor((L − s) ÷ s) + 1',
        'short = floor((L − 1.5 × s) ÷ s) + 1',
      ],
      where: {
        plants: 'the number of plants', rows: 'the number of rows', long: 'the plants in the first row and every second row after it',
        short: 'the plants in the rows between, which start half a space along', L: 'the length of the bed in centimetres', W: 'the width of the bed in centimetres',
        s: 'the distance between plants in centimetres',
      },
      assumes: ['Rows sit s × √3 ÷ 2 apart, so every plant is s from its neighbours, and plants keep half a space from each edge.', 'Other units are turned into centimetres first: an inch is 2.54 cm.'],
      inputs: { L: 'length', W: 'width', s: 'spacing' },
      results: { plants: 'plants', rows: 'rows' },
      cases: [{ length: 240, width: 120, spacing: 30, layout: 'triangular' }, { length: 365, width: 95, spacing: 22, layout: 'triangular' }, { length: 180, width: 150, spacing: 45, layout: 'triangular' }],
      covers: (args) => args.bedUnit === 'cm' && args.spacingUnit === 'cm' && args.length >= 1.5 * args.spacing,
    },
  ],
  params: {
    length: num('Length of the bed.'),
    width: num('Width of the bed.'),
    bedUnit: { type: 'enum', values: Object.keys(TO_CM), default: 'cm', description: 'Unit of the bed length and width.' },
    spacing: num('Distance between plants, as on the seed packet.'),
    spacingUnit: { type: 'enum', values: Object.keys(TO_CM), default: 'cm', description: 'Unit of the spacing.' },
    layout: { type: 'enum', values: ['square', 'triangular'], default: 'square', description: 'square: rows and columns; triangular: every other row shifted half a space, as in staggered planting.' },
  },
  run({ length, width, bedUnit, spacing, spacingUnit, layout }) {
    positive('length', length);
    positive('width', width);
    positive('spacing', spacing);
    // Plants keep half a space from each edge; the rest is shared out on the grid.
    const L = length * TO_CM[bedUnit]!, W = width * TO_CM[bedUnit]!, s = spacing * TO_CM[spacingUnit]!;
    need(s <= Math.min(L, W), 'The spacing is larger than the bed; no plant fits with half a space to each edge');
    const across = (span: number, step: number) => Math.floor((span - s) / step + 1e-9) + 1;
    let rows: number, plants: number, perRow: string;
    if (layout === 'square') {
      rows = across(W, s);
      const cols = across(L, s);
      plants = rows * cols;
      perRow = `${cols}`;
    } else {
      rows = across(W, (s * Math.sqrt(3)) / 2);
      const even = across(L, s);
      const odd = L - s - s / 2 >= -1e-9 ? Math.floor((L - s - s / 2) / s + 1e-9) + 1 : 0;
      plants = Math.ceil(rows / 2) * even + Math.floor(rows / 2) * odd;
      perRow = odd === even ? `${even}` : `${even} and ${odd} alternately`;
    }
    const areaM2 = (L * W) / 10_000;
    const areaFt2 = areaM2 * 10.7639104167;
    const gap = layout === 'square' ? s : (s * Math.sqrt(3)) / 2;
    // The row gap is marked out in the spacing's own unit; an imperial bed also gets plants per sq ft.
    const imperial = ['in', 'ft'].includes(bedUnit) || ['in', 'ft'].includes(spacingUnit);
    const rowGap = spacingUnit === 'cm' ? `${roundTo(gap, 1)} cm`
      : `${roundTo(gap / TO_CM[spacingUnit]!, spacingUnit === 'in' ? 1 : 2)} ${spacingUnit} (${roundTo(gap, 1)} cm)`;
    return out({
      plants, rows, perRow, layout,
      bedArea: `${roundTo(areaM2, 2)} m² (${roundTo(areaFt2, 2)} sq ft)`,
      perSquareMetre: roundTo(plants / areaM2, 2),
      ...(imperial ? { perSquareFoot: roundTo(plants / areaFt2, 2) } : {}),
      rowGap,
    });
  },
};
