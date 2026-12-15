import { ToolError, type Engine } from '../../registry.ts';
import { inRange, num, round } from './util.ts';

const RATIOS: Record<string, number> = {
  'minor-second': 16 / 15,
  'major-second': 9 / 8,
  'minor-third': 6 / 5,
  'major-third': 5 / 4,
  'perfect-fourth': 4 / 3,
  'augmented-fourth': Math.SQRT2,
  'perfect-fifth': 3 / 2,
  golden: (1 + Math.sqrt(5)) / 2,
  octave: 2,
};

const DECIMAL = /^\s*(\d+\.?\d*|\.\d+)\s*$/;

/** A ratio as a name, a decimal (1.25) or a fraction (3/2, also written 3:2). */
function ratioOf(text: string): number {
  const named = RATIOS[text.trim().toLowerCase()];
  const [top, bottom, extra] = text.split(/[/:]/);
  const fraction = extra === undefined && bottom !== undefined && DECIMAL.test(top!) && DECIMAL.test(bottom) ? Number(top) / Number(bottom) : NaN;
  const ratio = named ?? (bottom === undefined && DECIMAL.test(text) ? Number(text) : fraction);
  if (!Number.isFinite(ratio) || ratio <= 1 || ratio > 4) {
    throw new ToolError(`ratio must be a number above 1 and at most 4 (such as 1.25 or 3/2), or one of: ${Object.keys(RATIOS).join(', ')}`);
  }
  return ratio;
}

export const typeScale: Engine = {
  id: 'type-scale',
  formula: {
    lines: ['size = base × ratio^n', 'rem = size ÷ root'],
    where: {
      size: 'the font size at step n, in px', rem: 'the same size in rem', base: 'the base font size in px, which is step 0', ratio: 'the scale ratio',
      n: 'the step: above 0 for the larger sizes, below 0 for the smaller ones', root: 'the root font size in px',
    },
    assumes: [
      'A named ratio stands for its number: a major third is 5 ÷ 4, a perfect fourth 4 ÷ 3, the golden ratio (1 + √5) ÷ 2.',
      'A size is rounded to two decimal places in px and to three in rem.',
    ],
    // The step compared is the top one, the first the result lists.
    inputs: { base: 'base', ratio: 'ratio', n: 'data:steps.0.step', root: 'rootSize' },
    results: { size: 'steps.0.px', rem: 'steps.0.rem' },
    within: { size: 0.005, rem: 0.0005 },
    cases: [{ base: 16, ratio: '1.25', stepsUp: 2, stepsDown: 1 }, { base: 18, ratio: '1.333', stepsUp: 5, rootSize: 18 }, { ratio: '1.5', stepsUp: 3 }, { base: 14, ratio: '1.2', stepsUp: 0, stepsDown: 2 }],
    covers: (args) => DECIMAL.test(args.ratio),
  },
  params: {
    base: { type: 'number', description: 'Base font size in px (step 0).', default: 16 },
    ratio: { type: 'string', description: 'Scale ratio as a number (1.25), a fraction (3/2) or a name: minor-second (16/15), major-second (9/8), minor-third (6/5), major-third (5/4), perfect-fourth (4/3), augmented-fourth (sqrt 2), perfect-fifth (3/2), golden, octave.', default: '1.25' },
    stepsUp: { type: 'number', description: 'Steps above the base (0-20).', default: 6 },
    stepsDown: { type: 'number', description: 'Steps below the base (0-10).', default: 2 },
    rootSize: { type: 'number', description: 'Root font size in px used to express rem.', default: 16 },
    format: { type: 'enum', values: ['table', 'css'], description: 'A plain table, or CSS custom properties in rem.', default: 'table' },
  },
  run({ base, ratio, stepsUp, stepsDown, rootSize, format }) {
    inRange('base', base, 1, 1000);
    inRange('rootSize', rootSize, 1, 1000);
    inRange('stepsUp', stepsUp, 0, 20, true);
    inRange('stepsDown', stepsDown, 0, 10, true);
    const factor = ratioOf(ratio);
    const steps = [];
    for (let step = stepsUp; step >= -stepsDown; step--) {
      const size = base * factor ** step;
      steps.push({ step, px: round(size, 2), rem: round(size / rootSize, 3) });
    }
    const text = format === 'css'
      ? `:root {\n${steps.map(({ step, rem }) => `  --step-${step}: ${rem}rem;`).join('\n')}\n}`
      : ['step\tpx\trem', ...steps.map(({ step, px, rem }) => `${step}\t${px}\t${rem}`)].join('\n');
    return { text, data: { base, ratio: round(factor, 6), steps, svg: samples(steps) } };
  },
};

/** Sample text at each step's size (steps above 160 px are left out of the picture), largest first. */
function samples(steps: Array<{ step: number; px: number }>): string {
  const shown = steps.filter(({ px }) => px <= 160);
  let y = 12;
  const lines = shown.map(({ step, px }) => {
    y += Math.max(px * 1.25, 16);
    return `<text x="12" y="${round(y - px * 0.25, 2)}" font-family="system-ui, sans-serif" font-size="11" fill="#6b7280">${step}</text>`
      + `<text x="44" y="${round(y - px * 0.25, 2)}" font-family="system-ui, sans-serif" font-size="${px}" fill="#111827">Aa ${px} px</text>`;
  });
  const height = Math.ceil(y + 12);
  // Wide enough for the longest line, at about 0.6 em per character.
  const width = Math.max(320, Math.ceil(56 + Math.max(0, ...shown.map(({ px }) => px * 0.6 * `Aa ${px} px`.length))));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>Sample text at each step of the type scale</title><rect width="${width}" height="${height}" fill="#ffffff"/>${lines.join('')}</svg>`;
}

export const spacingScale: Engine = {
  id: 'spacing-scale',
  formula: [
    {
      title: 'Linear',
      when: { progression: 'linear' },
      lines: ['size = base × n', 'rem = size ÷ root'],
      where: { size: 'the spacing at step n, in px', rem: 'the same spacing in rem', base: 'the base unit in px', n: 'the number of the step, counted from 1', root: 'the root font size in px' },
      assumes: ['A spacing is rounded to two decimal places in px and to four in rem.'],
      // The step compared is the fifth, so a call needs at least five steps.
      inputs: { base: 'base', n: 'data:steps.4.step', root: 'rootSize' },
      results: { size: 'steps.4.px', rem: 'steps.4.rem' },
      within: { size: 0.005, rem: 0.00005 },
      cases: [{ base: 8 }, { base: 4, count: 12 }, { base: 6, count: 5, rootSize: 18 }, { base: 2.5, count: 8 }],
    },
    {
      title: 'Geometric',
      when: { progression: 'geometric' },
      lines: ['size = base × ratio^(n − 1)', 'rem = size ÷ root'],
      where: {
        size: 'the spacing at step n, in px', rem: 'the same spacing in rem', base: 'the base unit in px, which is step 1', ratio: 'the multiplier from one step to the next',
        n: 'the number of the step, counted from 1', root: 'the root font size in px',
      },
      assumes: ['A spacing is rounded to two decimal places in px and to four in rem.'],
      inputs: { base: 'base', ratio: 'ratio', n: 'data:steps.4.step', root: 'rootSize' },
      results: { size: 'steps.4.px', rem: 'steps.4.rem' },
      within: { size: 0.005, rem: 0.00005 },
      cases: [{ base: 8, progression: 'geometric' }, { base: 4, count: 6, progression: 'geometric', ratio: 1.5 }, { base: 2, count: 5, progression: 'geometric', ratio: 1.618, rootSize: 10 }, { base: 3, progression: 'geometric', ratio: 1.25 }],
    },
  ],
  params: {
    base: { type: 'number', description: 'Base unit in px.', default: 8 },
    count: { type: 'number', description: 'Number of steps (1-30).', default: 10 },
    progression: { type: 'enum', values: ['linear', 'geometric', 'fibonacci'], description: 'linear: base x n. geometric: base x ratio^(n-1). fibonacci: base x 1, 2, 3, 5, 8, ...', default: 'linear' },
    ratio: { type: 'number', description: 'Multiplier between steps for the geometric progression.', default: 2 },
    rootSize: { type: 'number', description: 'Root font size in px used to express rem.', default: 16 },
    format: { type: 'enum', values: ['table', 'css'], description: 'A plain table, or CSS custom properties in rem.', default: 'table' },
  },
  run({ base, count, progression, ratio, rootSize, format }) {
    inRange('base', base, 0.01, 1000);
    inRange('count', count, 1, 30, true);
    inRange('rootSize', rootSize, 1, 1000);
    if (progression === 'geometric' && (ratio <= 1 || ratio > 10)) throw new ToolError('ratio must be above 1 and at most 10');
    const multipliers: number[] = [];
    for (let n = 1; n <= count; n++) {
      if (progression === 'linear') multipliers.push(n);
      else if (progression === 'geometric') multipliers.push(ratio ** (n - 1));
      else multipliers.push(n <= 2 ? n : multipliers[n - 2]! + multipliers[n - 3]!);
    }
    const steps = multipliers.map((multiplier, i) => ({ step: i + 1, px: round(base * multiplier, 2), rem: round((base * multiplier) / rootSize, 4) }));
    const text = format === 'css'
      ? `:root {\n${steps.map(({ step, rem }) => `  --space-${step}: ${rem}rem;`).join('\n')}\n}`
      : ['step\tpx\trem', ...steps.map(({ step, px, rem }) => `${step}\t${px}\t${rem}`)].join('\n');
    return { text, data: { base, progression, steps } };
  },
};

export const fluidClamp: Engine = {
  id: 'fluid-clamp',
  formula: {
    lines: ['vw = (S₂ − S₁) ÷ (W₂ − W₁) × 100', 'px = S₁ − (S₂ − S₁) ÷ (W₂ − W₁) × W₁'],
    where: {
      vw: 'the part of the size that follows the viewport, in vw: hundredths of its width', px: 'the fixed part of the size, in px',
      'S₁': 'the size in px at the small viewport', 'S₂': 'the size in px at the large viewport',
      'W₁': 'the viewport width in px where the size starts to change', 'W₂': 'the viewport width in px where it stops changing',
    },
    assumes: [
      'Between the two widths the size is the fixed part plus the vw part, a straight line from S₁ to S₂; clamp() holds it at S₁ and S₂ outside them.',
      'Both parts are rounded to four decimal places, and the fixed part is written in rem unless px is asked for.',
    ],
    inputs: { 'S₁': 'minSize', 'S₂': 'maxSize', 'W₁': 'minViewport', 'W₂': 'maxViewport' },
    results: { vw: 'slopeVw', px: 'interceptPx' },
    within: 0.00005,
    cases: [{ minSize: 16, maxSize: 24 }, { minSize: 24, maxSize: 16 }, { minSize: 18, maxSize: 40, minViewport: 375, maxViewport: 1440 }, { minSize: 14, maxSize: 15.5, minViewport: 360, maxViewport: 1024 }],
  },
  params: {
    minSize: { type: 'number', description: 'Size in px at the small viewport.', required: true },
    maxSize: { type: 'number', description: 'Size in px at the large viewport.', required: true },
    minViewport: { type: 'number', description: 'Viewport width in px where the size starts to change.', default: 320 },
    maxViewport: { type: 'number', description: 'Viewport width in px where the size stops changing.', default: 1280 },
    rootSize: { type: 'number', description: 'Root font size in px used to express rem.', default: 16 },
    unit: { type: 'enum', values: ['rem', 'px'], description: 'Unit for the fixed parts.', default: 'rem' },
    property: { type: 'string', description: 'CSS property to wrap the value in, e.g. font-size; empty returns the bare clamp().', default: '' },
  },
  run({ minSize, maxSize, minViewport, maxViewport, rootSize, unit, property }) {
    inRange('rootSize', rootSize, 1, 1000);
    if (minViewport <= 0 || maxViewport <= minViewport) throw new ToolError('maxViewport must be greater than minViewport, and both above 0');
    if (property !== '' && !/^-{0,2}[a-zA-Z][\w-]*$/.test(property)) throw new ToolError('property must be a CSS property name such as font-size');
    const slope = (maxSize - minSize) / (maxViewport - minViewport);
    const intercept = minSize - slope * minViewport;
    const fixed = (pixels: number) => (unit === 'rem' ? `${num(pixels / rootSize, 4)}rem` : `${num(pixels, 4)}px`);
    // Written as "a + b" or "a - b" so the result reads cleanly with a negative slope or intercept.
    const fixedPart = fixed(Math.abs(intercept));
    const fluidPart = `${num(Math.abs(slope) * 100, 4)}vw`;
    const sign = (value: number) => (value < 0 ? '-' : '');
    const join = (value: number) => (value < 0 ? '-' : '+');
    const preferred = /^0(rem|px)$/.test(fixedPart) ? `${sign(slope)}${fluidPart}`
      : intercept < 0 ? `${sign(slope)}${fluidPart} ${join(intercept)} ${fixedPart}`
      : `${fixedPart} ${join(slope)} ${fluidPart}`;
    const value = slope === 0 ? fixed(minSize) : `clamp(${fixed(Math.min(minSize, maxSize))}, ${preferred}, ${fixed(Math.max(minSize, maxSize))})`;
    return {
      text: property ? `${property}: ${value};` : value,
      data: { value, slopeVw: round(slope * 100, 4), interceptPx: round(intercept, 4), minSize, maxSize, minViewport, maxViewport },
    };
  },
};
