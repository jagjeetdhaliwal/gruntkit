// Child growth percentiles from the CDC growth charts (2000): weight, length or height, head
// circumference and BMI for age, by the LMS method. The CDC data are public domain.
import { ToolError, type Engine } from '../../registry.ts';
import { normalCdf } from '../calc/probability.ts';
import { need, optNum, out, roundTo } from '../calc/util.ts';
import { CDC_LMS } from './growth-data.ts';

type Row = [number, number, number, number];
const parsed = new Map<string, Row[]>();

function table(name: string, sex: 'male' | 'female'): Row[] {
  const key = `${name}-${sex}`;
  let rows = parsed.get(key);
  if (!rows) {
    rows = CDC_LMS[name]![sex].split(';').map((row) => row.split(' ').map(Number) as Row);
    parsed.set(key, rows);
  }
  return rows;
}

/** L, M and S at an age in months, interpolated linearly between table rows. */
function lms(name: string, sex: 'male' | 'female', months: number): [number, number, number] | undefined {
  const rows = table(name, sex);
  if (months < rows[0]![0] || months > rows[rows.length - 1]![0]) return undefined;
  const i = Math.max(1, rows.findIndex((r) => r[0] >= months));
  const a = rows[i - 1]!;
  const b = rows[i]!;
  const t = b[0] === a[0] ? 0 : (months - a[0]) / (b[0] - a[0]);
  return [1, 2, 3].map((k) => a[k]! + t * (b[k]! - a[k]!)) as [number, number, number];
}

function zScore(x: number, [L, M, S]: [number, number, number]): number {
  return Math.abs(L) < 1e-9 ? Math.log(x / M) / S : ((x / M) ** L - 1) / (L * S);
}

/** The measurement at a z-score: M × (1 + L S z)^(1 / L), or undefined where that has no value. */
function valueAt(z: number, [L, M, S]: [number, number, number]): number | undefined {
  if (Math.abs(L) < 1e-9) return M * Math.exp(S * z);
  const base = 1 + L * S * z;
  return base > 0 ? M * base ** (1 / L) : undefined;
}

const pct = (z: number) => {
  const p = normalCdf(z) * 100;
  return p < 0.1 ? '< 0.1' : p > 99.9 ? '> 99.9' : roundTo(p, 1);
};

export const growthPercentile: Engine = {
  id: 'health-growth-percentile',
  params: {
    sex: { type: 'enum', values: ['male', 'female'], required: true, description: 'The child\'s sex: boys and girls have separate charts.' },
    ageMonths: optNum('Age in months (decimals allowed); birth to 240 months (20 years).'),
    ageYears: optNum('Or age in years (decimals allowed), from birth to 20.'),
    weight: optNum('Weight.'),
    height: optNum('Length (lying down, under 2 years) or height (standing, 2 years and over).'),
    head: optNum('Head circumference (birth to 36 months).'),
    units: { type: 'enum', values: ['metric', 'imperial'], default: 'metric', description: 'metric: kg and cm; imperial: lb and inches.' },
  },
  run({ sex, ageMonths, ageYears, weight, height, head, units }) {
    need((ageMonths === undefined) !== (ageYears === undefined), 'Give the age as either "ageMonths" or "ageYears"');
    const months = ageMonths ?? ageYears! * 12;
    need(months >= 0 && months <= 240, 'The CDC charts cover birth to 20 years (240 months)');
    need(weight !== undefined || height !== undefined || head !== undefined, 'Give at least one of "weight", "height" and "head"');
    const imperial = units === 'imperial';
    const kg = weight === undefined ? undefined : imperial ? weight * 0.45359237 : weight;
    const cm = height === undefined ? undefined : imperial ? height * 2.54 : height;
    const headCm = head === undefined ? undefined : imperial ? head * 2.54 : head;
    for (const [name, v] of Object.entries({ weight: kg, height: cm, head: headCm })) if (v !== undefined) need(v > 0, `"${name}" must be greater than 0`);
    const s = sex as 'male' | 'female';
    const infant = months < 24;
    const result: Record<string, unknown> = {};
    const add = (label: string, x: number | undefined, tableName: string) => {
      if (x === undefined) return;
      const params = lms(tableName, s, months);
      need(params, `No CDC ${label} chart covers ${roundTo(months, 1)} months`);
      const z = zScore(x, params);
      // Plausibility uses the CDC's modified z-score (the 2000 charts' "biologically implausible
      // values" check): the distance from the median in units of half the median-to-z=±2 gap on
      // that side, so the skewed high side of weight and BMI is not squashed. The CDC limits:
      // weight −5 to +8, height −5 to +4, BMI −4 to +8, head −5 to +5.
      const M = params[1];
      const [z2low, z2high] = [valueAt(-2, params) ?? 0, valueAt(2, params)!];
      const modified = x < M ? (x - M) / ((M - z2low) / 2) : (x - M) / ((z2high - M) / 2);
      const [lowZ, highZ] = label.startsWith('bmi') ? [-4, 8] : label.startsWith('weight') ? [-5, 8] : label.startsWith('head') ? [-5, 5] : [-5, 4];
      if (!(modified >= lowZ && modified <= highZ)) {
        const low = Math.max(0, M + (lowZ * (M - z2low)) / 2);
        const high = M + (highZ * (z2high - M)) / 2;
        const unit = label.startsWith('bmi') ? 'kg/m2' : label.startsWith('weight') ? 'kg' : 'cm';
        throw new ToolError(`${label.replace(/ForAge$/, '')}: ${roundTo(x, 1)} ${unit} is far outside the CDC chart at ${roundTo(months, 1)} months (median ${roundTo(M, 1)} ${unit}; modified z-score ${roundTo(modified, 1)}). The CDC treats a modified z-score outside ${lowZ} to +${highZ} as biologically implausible, almost certainly a mistake in the value or the unit; at this age that leaves ${roundTo(low, 1)} to ${roundTo(high, 1)} ${unit}`);
      }
      result[label] = { percentile: pct(z), z: roundTo(z, 2), median: roundTo(params[1], 2) };
    };
    add('weightForAge', kg, infant ? 'weightInfant' : 'weight');
    add(infant ? 'lengthForAge' : 'heightForAge', cm, infant ? 'lengthInfant' : 'stature');
    if (headCm !== undefined) need(months <= 36, 'The head circumference chart runs to 36 months');
    add('headForAge', headCm, 'headInfant');
    if (kg !== undefined && cm !== undefined && !infant) {
      const bmi = kg / (cm / 100) ** 2;
      add('bmiForAge', bmi, 'bmi');
      const entry = result.bmiForAge as { percentile: number | string; z: number };
      const p = normalCdf(entry.z) * 100;
      result.bmi = roundTo(bmi, 1);
      result.bmiCategory = p < 5 ? 'underweight (below the 5th percentile)' : p < 85 ? 'healthy weight (5th to under 85th)' : p < 95 ? 'overweight (85th to under 95th)' : 'obesity (95th percentile or above)';
    }
    result.medianUnits = 'kg, cm and kg/m2';
    result.note = `CDC growth charts (2000), LMS method: z = ((x / M)^L − 1) / (L × S). ${infant ? 'Under 2 years the CDC recommends the WHO standards, which can differ a little. ' : ''}BMI categories are the CDC's for ages 2 to 20; above the 97th percentile the 2000 charts are less precise. A single reading says little: doctors watch the trend. Not medical advice.`;
    const { data } = out(result);
    // The text reads as sentences; the data keeps the objects for agents.
    const labels: Record<string, [string, string]> = {
      weightForAge: ['weight-for-age', 'kg'], lengthForAge: ['length-for-age', 'cm'], heightForAge: ['height-for-age', 'cm'],
      headForAge: ['head circumference-for-age', 'cm'], bmiForAge: ['BMI-for-age', 'kg/m2'],
    };
    const lines: string[] = [];
    for (const [key, [label, unit]] of Object.entries(labels)) {
      const entry = result[key] as { percentile: number | string; z: number; median: number } | undefined;
      if (entry) lines.push(`${label}: percentile ${entry.percentile} (z ${entry.z}; median ${entry.median} ${unit})`);
    }
    if (result.bmi !== undefined) lines.push(`BMI: ${result.bmi} kg/m2, ${result.bmiCategory}`);
    else if (!infant && (kg === undefined) !== (cm === undefined)) lines.push(`Give the ${kg === undefined ? 'weight' : 'height'} too for the BMI-for-age percentile (ages 2 to 20).`);
    else if (infant && kg !== undefined && cm !== undefined) lines.push('BMI-for-age starts at 2 years (24 months).');
    lines.push(String(result.note));
    return { text: lines.join('\n'), data };
  },
};
