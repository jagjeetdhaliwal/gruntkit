// A test score as a percentage and a letter grade (17/20 = 85% = B), with an optional
// grading table for every score on the test, like a teacher's grade chart.
import type { Engine } from '../../registry.ts';
import { clean, need, num } from './util.ts';
import { q, qApprox, qDiv, qFromNumber, qMul, qNumber, qSub, type Q } from './exact.ts';

// Lower bound of each letter, in percent. The first scale is the common US plus/minus one.
const SCALES: Record<string, [string, number][]> = {
  'us-plus-minus': [['A+', 97], ['A', 93], ['A-', 90], ['B+', 87], ['B', 83], ['B-', 80], ['C+', 77], ['C', 73], ['C-', 70], ['D+', 67], ['D', 63], ['D-', 60], ['F', 0]],
  us: [['A', 90], ['B', 80], ['C', 70], ['D', 60], ['F', 0]],
  'uk-gcse': [['9', 90], ['8', 80], ['7', 70], ['6', 60], ['5', 50], ['4', 40], ['3', 30], ['2', 20], ['1', 10], ['U', 0]],
  none: [],
};

/** fraction ≥ percent / 100, exactly. */
const atLeast = (a: Q, percent: number) => a.n * 100n >= BigInt(percent) * a.d;

function letter(fraction: Q, scale: string): string {
  for (const [name, cut] of SCALES[scale]!) if (atLeast(fraction, cut)) return name;
  return '';
}

/**
 * A percentage to 2 decimals for the text (86.67%); the data keeps 12 digits. Rounded down instead
 * where rounding up would cross into the next grade (89.996% shows as 89.99%, a B+, not 90%).
 */
function shownPercent(percent: number | string, fraction: Q, scale: string): number | string {
  if (typeof percent !== 'number') return percent;
  const near = Math.round(percent * 100) / 100;
  return letter(qDiv(qFromNumber(near), q(100n)), scale) === letter(fraction, scale) ? near : Math.floor(percent * 100) / 100;
}

export const testGrade: Engine = {
  id: 'calc-test-grade',
  formula: {
    lines: ['percent = score ÷ total × 100', 'missed = total − score'],
    where: { percent: 'the score as a percentage', missed: 'the points missed', score: 'the points scored, or the questions right', total: 'the points possible, or the number of questions' },
    assumes: [
      'The letter is read from the scale chosen: on the first one, the A grades start at 90%, the B grades at 80%, the C grades at 70% and the D grades at 60%.',
      'The percentage is never rounded up into the next grade: 89.996% is still a B+.',
    ],
    inputs: { score: 'score', total: 'total' },
    results: { percent: 'percent', missed: 'missed' },
    cases: [{ score: 17, total: 20 }, { score: 43.5, total: 60 }, { score: 78 }],
  },
  params: {
    score: num('Points scored (or questions right).'),
    total: num('Points possible (or number of questions).', 100),
    scale: { type: 'enum', values: Object.keys(SCALES), default: 'us-plus-minus', description: 'Letter scale: us-plus-minus (A+ 97, A 93, A- 90, B+ 87 ... F below 60), us (A 90, B 80, C 70, D 60), uk-gcse (an even 10-point split, 9 to 1, not an exam board\'s boundaries) or none.', valueLabels: { 'us-plus-minus': 'US with + and −', us: `US (${SCALES.us!.filter(([, from]) => from > 0).map(([grade, from]) => `${grade} ${from}`).join(', ')})`, 'uk-gcse': 'UK GCSE (9 to 1)', none: 'None' } },
    table: { type: 'boolean', default: false, description: 'Also list every whole score from the total down to 0 with its percentage and grade (a grading chart).' },
  },
  run({ score, total, scale, table }) {
    need(total > 0, '"total" must be greater than 0');
    need(score >= 0, '"score" must be 0 or more');
    const s = qFromNumber(score), t = qFromNumber(total);
    const fraction = qDiv(s, t);
    const pct = qApprox(qMul(fraction, q(100n)));
    const grade = scale === 'none' ? '' : letter(fraction, scale);
    const wrong = qApprox(qSub(t, s));
    const lines = [`${score}/${total} = ${shownPercent(pct, fraction, scale)}%${grade ? ` = ${grade}` : ''}`];
    // Above the total, the points over are extra credit, not a negative number missed.
    lines.push(score > total ? `extra credit: ${qApprox(qSub(s, t))} (the score is above the total)` : `missed: ${wrong}`);
    const data: Record<string, unknown> = { percent: pct, grade, missed: wrong };
    if (table) {
      need(Number.isInteger(total) && total <= 1000, 'A grading table needs a whole-number total of at most 1000');
      const rows: [number, number, string][] = [];
      for (let k = total; k >= 0; k--) {
        const f = qDiv(q(BigInt(k)), t);
        rows.push([k, clean(qNumber(qMul(f, q(100n)))), scale === 'none' ? '' : letter(f, scale)]);
      }
      lines.push('', 'score  percent  grade', ...rows.map(([k, p, g]) => `${String(k).padStart(5)}  ${`${shownPercent(p, qDiv(q(BigInt(k)), t), scale)}%`.padStart(7)}  ${g}`.trimEnd()));
      data.table = rows.map(([k, p, g]) => ({ score: k, percent: p, grade: g }));
    }
    return { text: lines.join('\n'), data };
  },
};
