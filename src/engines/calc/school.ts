// Marks and grades: CGPA to percentage, attendance targets, and the score needed on a final exam.
import type { Engine, Formula } from '../../registry.ts';
import { clean, need, nonNegative, num, out, roundTo } from './util.ts';
import { q, qAdd, qDiv, qFromNumber, qMul, qNumber, qSub, type Q } from './exact.ts';

// Each rule turns a grade point average into a percentage and back. The formulas are the
// ones the named bodies publish; a university's own rule, where it has one, takes precedence.
const CGPA_RULES = {
  cbse: { scale: 10, formula: 'percentage = CGPA × 9.5 (CBSE, 10-point scale)', toPercent: (g: number) => g * 9.5, toGpa: (p: number) => p / 9.5 },
  aicte: { scale: 10, formula: 'percentage = (CGPA - 0.75) × 10 (AICTE, also used by VTU; 10-point scale)', toPercent: (g: number) => (g - 0.75) * 10, toGpa: (p: number) => p / 10 + 0.75 },
  mumbai: { scale: 10, formula: 'percentage = 7.1 × CGPI + 11 (University of Mumbai, 10-point scale)', toPercent: (g: number) => 7.1 * g + 11, toGpa: (p: number) => (p - 11) / 7.1 },
  'linear-10': { scale: 10, formula: 'percentage = CGPA / 10 × 100 (straight proportion on a 10-point scale)', toPercent: (g: number) => g * 10, toGpa: (p: number) => p / 10 },
  'linear-4': { scale: 4, formula: 'percentage = GPA / 4 × 100 (straight proportion on a 4-point scale; US colleges do not convert this way officially)', toPercent: (g: number) => g * 25, toGpa: (p: number) => p / 25 },
} as const;

/**
 * The two formulas a rule's page shows, one for each direction. `grade` is the letter the rule's body uses for the
 * grade point average, `forward` and `back` the right-hand sides, and `says` where the rule comes from.
 */
function cgpaFormulas(rule: keyof typeof CGPA_RULES, name: string, grade: string, forward: string, back: string, says: string, grades: number[], percentages: number[]): Formula[] {
  const where = { P: 'the percentage', [grade]: `the grade point average on a ${CGPA_RULES[rule].scale}-point scale` };
  return [
    {
      title: `${name}: ${grade} to percentage`,
      when: { rule, direction: 'to-percentage' },
      lines: [`P = ${forward}`],
      where,
      assumes: [says],
      inputs: { [grade]: 'value' },
      results: { P: 'percentage' },
      cases: grades.map((value) => ({ value, rule })),
    },
    {
      title: `${name}: percentage to ${grade}`,
      when: { rule, direction: 'to-cgpa' },
      lines: [`${grade} = ${back}`],
      where: { [grade]: where[grade]!, P: where.P },
      assumes: [says],
      inputs: { P: 'value' },
      results: { [grade]: 'cgpa' },
      cases: percentages.map((value) => ({ value, rule, direction: 'to-cgpa' })),
    },
  ];
}

export const cgpa: Engine = {
  id: 'calc-cgpa',
  formula: [
    ...cgpaFormulas('cbse', 'CBSE', 'CGPA', 'CGPA × 9.5', 'P ÷ 9.5', 'This is the rule CBSE publishes for its 10-point scale; a university’s own rule, where it has one, comes first.', [8.6, 7.2], [76, 62.5]),
    ...cgpaFormulas('aicte', 'AICTE and VTU', 'CGPA', '(CGPA − 0.75) × 10', 'P ÷ 10 + 0.75', 'This is the rule AICTE publishes, which VTU also uses; a university’s own rule, where it has one, comes first.', [8.6, 7.2], [76, 62.5]),
    ...cgpaFormulas('mumbai', 'University of Mumbai', 'CGPI', '7.1 × CGPI + 11', '(P − 11) ÷ 7.1', 'This is the University of Mumbai’s rule for its 10-point CGPI.', [8, 6.4], [67.8, 55]),
    ...cgpaFormulas('linear-10', 'Straight proportion, 10-point scale', 'CGPA', 'CGPA ÷ 10 × 100', 'P ÷ 100 × 10', 'This is a plain proportion of the top grade, for when no official rule applies.', [8.6, 7.2], [76, 62.5]),
    ...cgpaFormulas('linear-4', 'Straight proportion, 4-point scale', 'GPA', 'GPA ÷ 4 × 100', 'P ÷ 100 × 4', 'This is a plain proportion of the top grade; colleges in the United States do not convert a GPA to a percentage officially.', [3.4, 2.9], [85, 72.5]),
  ],
  params: {
    value: num('The CGPA (or the percentage, when direction is to-cgpa).'),
    rule: {
      type: 'enum', values: Object.keys(CGPA_RULES), default: 'cbse',
      description: 'Conversion rule: cbse (× 9.5), aicte ((CGPA - 0.75) × 10, also VTU), mumbai (7.1 × CGPI + 11), linear-10 (× 10) or linear-4 (× 25).', valueLabels: { cbse: 'CBSE (× 9.5)', aicte: 'AICTE and VTU ((CGPA − 0.75) × 10)', mumbai: 'University of Mumbai (7.1 × CGPI + 11)', 'linear-10': '10-point scale, straight (× 10)', 'linear-4': '4-point scale, straight (× 25)' }, hint: 'The rule your board or university converts by.' },
    direction: { type: 'enum', values: ['to-percentage', 'to-cgpa'], default: 'to-percentage', description: 'Convert a CGPA to a percentage, or a percentage back to a CGPA.', valueLabels: { 'to-percentage': 'CGPA to percentage', 'to-cgpa': 'Percentage to CGPA' } },
  },
  run({ value, rule, direction }) {
    const r = CGPA_RULES[rule as keyof typeof CGPA_RULES];
    if (direction === 'to-percentage') {
      need(value >= 0 && value <= r.scale, `"value" must be a CGPA between 0 and ${r.scale}`);
      const percentage = clean(r.toPercent(value));
      need(percentage >= 0, `A CGPA of ${value} gives a negative percentage under this rule`);
      return out({ percentage, cgpa: value, rule: r.formula });
    }
    need(value >= 0 && value <= 100, '"value" must be a percentage between 0 and 100');
    const result = clean(r.toGpa(value));
    need(result >= 0 && result <= r.scale + 1e-9, `${value}% is outside what this rule can produce on a ${r.scale}-point scale`);
    return out({ cgpa: result, cgpaRounded: roundTo(result, 2), percentage: value, rule: r.formula });
  },
};

const ceilQ = (x: Q): bigint => (x.n >= 0n ? (x.n + x.d - 1n) / x.d : -((-x.n) / x.d));
const floorQ = (x: Q): bigint => (x.n >= 0n ? x.n / x.d : -((-x.n + x.d - 1n) / x.d));

export const attendance: Engine = {
  id: 'calc-attendance',
  formula: [
    {
      title: 'Attendance so far',
      lines: ['percent = a ÷ t × 100'],
      where: { percent: 'the attendance in percent', a: 'the classes attended', t: 'the classes held so far' },
      inputs: { a: 'attended', t: 'total' },
      results: { percent: 'percent' },
      cases: [{ attended: 30, total: 45 }, { attended: 45, total: 50 }, { attended: 52, total: 64 }],
    },
    {
      title: 'Classes that can be missed, at or above the target',
      lines: ['skip = floor(100 × a ÷ T − t)'],
      where: { skip: 'the classes that can be missed in a row without falling below the target', a: 'the classes attended', t: 'the classes held so far', T: 'the attendance to keep, in percent' },
      assumes: ['A missed class is still a class held, so each one adds 1 to t and nothing to a.', 'Here floor rounds down to a whole number.'],
      inputs: { a: 'attended', t: 'total', T: 'targetPercent' },
      results: { skip: 'canSkip' },
      cases: [{ attended: 45, total: 50 }, { attended: 68, total: 80, targetPercent: 80 }, { attended: 120, total: 131, targetPercent: 85 }],
      covers: (args) => args.attended * 100 >= args.targetPercent * args.total,
    },
    {
      title: 'Classes to attend, below the target',
      lines: ['need = ceil((T × t − 100 × a) ÷ (100 − T))'],
      where: { need: 'the classes to attend in a row to reach the target', a: 'the classes attended', t: 'the classes held so far', T: 'the attendance to keep, in percent' },
      assumes: ['Each class attended adds 1 to both a and t.', 'Here ceil rounds up to a whole number.', 'A target of 100% cannot be reached once a class has been missed.'],
      inputs: { a: 'attended', t: 'total', T: 'targetPercent' },
      results: { need: 'classesNeeded' },
      cases: [{ attended: 30, total: 45 }, { attended: 60, total: 80, targetPercent: 80 }, { attended: 41, total: 70, targetPercent: 65 }],
      covers: (args) => args.attended * 100 < args.targetPercent * args.total && args.targetPercent < 100,
    },
  ],
  params: {
    attended: num('Classes you attended.'),
    total: num('Classes held so far.'),
    targetPercent: num('Attendance you need to keep, in percent.', 75),
  },
  run({ attended, total, targetPercent }) {
    need(Number.isInteger(attended) && Number.isInteger(total), '"attended" and "total" must be whole numbers');
    nonNegative('attended', attended);
    need(total > 0, '"total" must be greater than 0');
    need(attended <= total, '"attended" cannot be more than "total"');
    need(targetPercent > 0 && targetPercent <= 100, '"targetPercent" must be above 0 and at most 100');
    // Exact fractions, so a target of exactly 75% is met at exactly 75%.
    const p = qDiv(qFromNumber(targetPercent), q(100n));
    const a = q(BigInt(attended));
    const t = q(BigInt(total));
    const current = qDiv(a, t);
    const percent = clean((attended / total) * 100);
    const meets = qSub(current, p).n >= 0n;
    if (meets) {
      // Largest k with a / (t + k) >= p, so k = floor(a / p - t).
      const skip = floorQ(qSub(qDiv(a, p), t));
      const after = total + Number(skip);
      return out({
        percent, meetsTarget: true, canSkip: Number(skip),
        percentAfterSkipping: clean((attended / after) * 100),
        summary: skip === 0n
          ? `Missing the next class would take you below ${targetPercent}%, so attend it.`
          : `You can miss the next ${skip} class${skip === 1n ? '' : 'es'} and stay at or above ${targetPercent}%.`,
      });
    }
    need(targetPercent < 100, 'A target of 100% can no longer be reached once a class has been missed');
    // Smallest n with (a + n) / (t + n) >= p, so n = ceil((p·t - a) / (1 - p)).
    const needed = ceilQ(qDiv(qSub(qMul(p, t), a), qSub(q(1n), p)));
    return out({
      percent, meetsTarget: false, classesNeeded: Number(needed),
      percentAfterAttending: clean(((attended + Number(needed)) / (total + Number(needed))) * 100),
      summary: `Attend the next ${needed} class${needed === 1n ? '' : 'es'} in a row to reach ${targetPercent}%.`,
    });
  },
};

export const finalGrade: Engine = {
  id: 'calc-final-grade',
  formula: {
    lines: ['F = (G − C × (1 − w)) ÷ w', 'w = W ÷ 100', 'best = C × (1 − w) + 100 × w', 'worst = C × (1 − w)'],
    where: {
      F: 'the score needed on the final, in percent', best: 'the overall grade with 100% on the final', worst: 'the overall grade with 0% on the final',
      G: 'the overall grade wanted, in percent', C: 'the grade so far, in percent, over everything but the final',
      w: 'the weight of the final, as a fraction', W: 'how much the final counts towards the overall grade, in percent',
    },
    assumes: [
      'The grade so far counts for all of the course that is not the final.',
      'A score above 100 cannot be reached without extra credit, and a score of 0 or less means the grade is already secured.',
    ],
    inputs: { G: 'targetPercent', C: 'currentPercent', W: 'finalWeightPercent' },
    results: { F: 'neededOnFinal', best: 'overallWith100', worst: 'overallWith0' },
    cases: [{ currentPercent: 82, targetPercent: 85, finalWeightPercent: 30 }, { currentPercent: 71.5, targetPercent: 80, finalWeightPercent: 40 }],
  },
  params: {
    currentPercent: num('Your grade so far, in percent, over everything except the final.'),
    targetPercent: num('The overall grade you want, in percent.'),
    finalWeightPercent: num('How much the final counts towards the overall grade, in percent.'),
  },
  run({ currentPercent, targetPercent, finalWeightPercent }) {
    nonNegative('currentPercent', currentPercent);
    nonNegative('targetPercent', targetPercent);
    need(finalWeightPercent > 0 && finalWeightPercent <= 100, '"finalWeightPercent" must be above 0 and at most 100');
    const w = qDiv(qFromNumber(finalWeightPercent), q(100n));
    const c = qFromNumber(currentPercent);
    const g = qFromNumber(targetPercent);
    const rest = qSub(q(1n), w);
    // target = current × (1 - w) + final × w
    const needed = qDiv(qSub(g, qMul(c, rest)), w);
    const neededValue = qNumber(needed);
    const withScore = (score: number) => clean(qNumber(qAdd(qMul(c, rest), qMul(qFromNumber(score), w))));
    // A minimum score, so it is rounded up to the next 0.01: 79.6333... needs 79.64.
    const scaled = needed.n * 100n;
    const roundedUp = Number(scaled / needed.d + (scaled % needed.d > 0n ? 1n : 0n)) / 100;
    const verdict = neededValue > 100 ? 'not reachable even with 100% on the final'
      : neededValue <= 0 ? 'already secured whatever you score on the final'
        : `reachable with ${roundedUp}% or more on the final`;
    const record = {
      neededOnFinal: clean(neededValue), verdict,
      overallWith100: withScore(100), overallWith0: withScore(0),
      formula: 'needed = (target - current × (1 - weight)) / weight',
    };
    // The data keeps the exact figures; the text shows two decimals, and 0 rather than a negative exam score.
    const result = out(record);
    const shown = out({ ...record, neededOnFinal: Math.max(0, roundedUp), overallWith100: roundTo(record.overallWith100, 2), overallWith0: roundTo(record.overallWith0, 2) });
    const note = targetPercent > 100 ? `A target of ${targetPercent}% is above 100%, which only extra credit can reach; check it is not a typo.` : undefined;
    return { ...result, text: shown.text, ...(note ? { note } : {}) };
  },
};
