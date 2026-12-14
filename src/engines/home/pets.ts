// Pets: dog and cat ages in human years, how much to feed a dog, pet due dates and the
// chocolate risk to a dog. Also a love calculator, which is only a joke.
import { ToolError, type Engine } from '../../registry.ts';
import { dayNumber, formatDate, fromDayNumber } from '../convert/time-core.ts';
import { readDay } from '../dates/common.ts';
import { need, num, optNum, out, positive, roundTo } from '../calc/util.ts';

const LB = 0.45359237;

// ----- dog age -----

// After the second year, human years added per dog year, by adult size.
const DOG_STEP: Record<string, number> = { small: 4, medium: 5, large: 6, giant: 7 };

export const dogAge: Engine = {
  id: 'home-dog-age',
  params: {
    age: num('The dog\'s age in years (decimals allowed, so 0.5 is six months).'),
    size: { type: 'enum', values: ['small', 'medium', 'large', 'giant'], default: 'medium', description: 'Adult size: small up to 9 kg (20 lb), medium 10 to 23 kg, large 24 to 41 kg, giant above.' },
  },
  run({ age, size }) {
    positive('age', age);
    need(age <= 30, '"age" must be 30 years or less');
    const step = DOG_STEP[size]!;
    const chart = age <= 1 ? 15 * age : age <= 2 ? 15 + 9 * (age - 1) : 24 + step * (age - 2);
    const epigenetic = age >= 1 ? 16 * Math.log(age) + 31 : undefined;
    return out({
      humanYears: roundTo(chart, 1), epigeneticHumanYears: epigenetic === undefined ? undefined : roundTo(epigenetic, 1),
      note: `The size chart counts the first year as 15 human years, the second as 9 and each one after as ${step} for a ${size} dog. The epigenetic figure is 16 × ln(age) + 31 from Wang et al. (Cell Systems, 2020), measured in Labradors and meaningful from age 1. Both are rough comparisons, for fun.`,
    });
  },
};

// ----- cat age -----

// Human-year equivalents used in the AAHA/AAFP Feline Life Stage Guidelines (2021): points up to 2 years.
const CAT_POINTS: [number, number][] = [[0, 0], [1 / 12, 1], [0.25, 4], [0.5, 10], [1, 15], [1.5, 21], [2, 24]];

export const catAge: Engine = {
  id: 'home-cat-age',
  params: {
    age: num('The cat\'s age in years (decimals allowed, so 0.5 is six months).'),
  },
  run({ age }) {
    positive('age', age);
    need(age <= 35, '"age" must be 35 years or less');
    let human: number;
    if (age >= 2) human = 24 + 4 * (age - 2);
    else {
      const i = CAT_POINTS.findIndex(([a]) => a >= age);
      const [a0, h0] = CAT_POINTS[i - 1]!;
      const [a1, h1] = CAT_POINTS[i]!;
      human = h0 + ((h1 - h0) * (age - a0)) / (a1 - a0);
    }
    const stage = age < 1 ? 'kitten (up to 1 year)' : age < 7 ? 'young adult (1 to 6 years)' : age < 11 ? 'mature adult (7 to 10 years)' : 'senior (over 10 years)';
    return out({
      humanYears: roundTo(human, 1), lifeStage: stage,
      note: 'The first year is about 15 human years, the second takes a cat to 24, and each year after adds 4, as in the AAHA/AAFP Feline Life Stage Guidelines (2021), which also define the life stages.',
    });
  },
};

// ----- dog food -----

// Multiples of the resting energy requirement (RER) for typical dogs, as in the WSAVA and NRC guidance.
const DOG_FACTOR: Record<string, [number, string]> = {
  'neutered-adult': [1.6, 'neutered adult'], 'intact-adult': [1.8, 'intact adult'], 'inactive-adult': [1.2, 'inactive or obesity-prone adult'],
  'weight-loss': [1.0, 'weight loss (feed for the target weight)'], 'puppy-under-4-months': [3.0, 'puppy under 4 months'],
  'puppy-over-4-months': [2.0, 'puppy from 4 months to adult'], 'working-light': [2.0, 'light work'], 'working-heavy': [5.0, 'heavy work'],
};

export const dogFood: Engine = {
  id: 'home-dog-food',
  params: {
    weight: num('The dog\'s weight (its target weight for weight loss).'),
    unit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the weight.' },
    stage: { type: 'enum', values: Object.keys(DOG_FACTOR), default: 'neutered-adult', description: 'Life stage and activity, which sets the multiple of the resting energy need: neutered adult 1.6, intact 1.8, inactive 1.2, weight loss 1.0, puppy under 4 months 3.0, older puppy 2.0, light work 2.0, heavy work 5.0.' },
    kcalPerKg: optNum('Energy in the food, kcal per kg, from the bag (kcal/kg ME); gives grams a day.'),
    kcalPerCup: optNum('Or kcal per cup (8 fl oz measuring cup), from the bag; gives cups a day.'),
    treatsPercent: num('Share of the calories given as treats, in percent; 10 at most is the usual advice.', 10),
  },
  run({ weight, unit, stage, kcalPerKg, kcalPerCup, treatsPercent }) {
    positive('weight', weight);
    const kg = unit === 'kg' ? weight : weight * LB;
    need(kg >= 0.5 && kg <= 120, 'The weight must be between 0.5 and 120 kg');
    need(treatsPercent >= 0 && treatsPercent <= 50, '"treatsPercent" must be from 0 to 50');
    const rer = 70 * kg ** 0.75;
    const [factor, label] = DOG_FACTOR[stage]!;
    const daily = rer * factor;
    const fromFood = daily * (1 - treatsPercent / 100);
    let amount: Record<string, number> = {};
    if (kcalPerKg !== undefined) { positive('kcalPerKg', kcalPerKg); amount = { ...amount, gramsPerDay: roundTo((fromFood / kcalPerKg) * 1000, 0) }; }
    if (kcalPerCup !== undefined) { positive('kcalPerCup', kcalPerCup); amount = { ...amount, cupsPerDay: roundTo(fromFood / kcalPerCup, 2) }; }
    return out({
      restingKcal: roundTo(rer, 0), dailyKcal: roundTo(daily, 0), factor, stage: label, kcalFromFood: roundTo(fromFood, 0), kcalForTreats: roundTo(daily - fromFood, 0),
      ...amount,
      note: 'Resting energy requirement RER = 70 × kg^0.75 kcal a day, times a life-stage factor (WSAVA and NRC guidance). Dogs vary by up to 50% either way: weigh yours every few weeks and adjust, and ask your vet for a dog with a health condition.',
    });
  },
};

// ----- pet due dates -----

// Gestation in days from mating: typical, shortest and longest usual.
const GESTATION: Record<string, [number, number, number]> = {
  dog: [63, 58, 68], cat: [65, 63, 67], rabbit: [31, 28, 35], 'guinea-pig': [68, 59, 72], hamster: [16, 15, 18],
  ferret: [42, 40, 44], horse: [340, 320, 370], cow: [283, 279, 287], goat: [150, 145, 155], sheep: [147, 142, 152], pig: [114, 111, 117],
};

export const petDueDate: Engine = {
  id: 'home-pet-due-date',
  params: {
    species: { type: 'enum', values: Object.keys(GESTATION), default: 'dog', description: 'The animal.' },
    matingDate: { type: 'string', required: true, description: 'Date of mating (the first, if there were several), as YYYY-MM-DD.' },
    asOf: { type: 'string', default: 'today', description: 'Date to count from for the days left, as YYYY-MM-DD, or "today".' },
  },
  run({ species, matingDate, asOf }) {
    const mated = readDay(String(matingDate), 'matingDate', 'UTC');
    const now = readDay(String(asOf), 'asOf', 'UTC');
    const [typical, low, high] = GESTATION[species]!;
    const start = dayNumber(mated);
    const due = start + typical;
    const day = dayNumber(now) - start;
    const latest = formatDate(fromDayNumber(start + high));
    const asOfText = String(asOf).trim().toLowerCase() === 'today' ? 'today' : formatDate(now);
    // Say why the day count is missing rather than dropping it silently.
    const status = day < 0 ? `The mating date is after ${asOfText}; check the date and year.`
      : day > high ? `The usual birth window ended on ${latest}; see a vet if there has been no birth.`
        : day > typical ? `Past the typical due date; the usual birth window ends on ${latest}.`
          : undefined;
    return out({
      dueDate: formatDate(fromDayNumber(due)), earliest: formatDate(fromDayNumber(start + low)), latest,
      gestationDays: typical, dayOfPregnancy: day >= 0 && day <= high ? day : undefined,
      daysToGo: day >= 0 && due - dayNumber(now) >= 0 ? due - dayNumber(now) : undefined, status,
      note: `A ${species.replace('-', ' ')} carries for about ${typical} days (usually ${low} to ${high}) from mating. Mating is not ovulation, so births vary; your vet can date a pregnancy by scan or hormone tests and should see any animal overdue or in distress.`,
    });
  },
};

// ----- chocolate and dogs -----

// Theobromine plus caffeine in mg per ounce, from the Merck Veterinary Manual's chocolate toxicosis chapter.
const CHOCOLATE: Record<string, [number, string]> = {
  'white': [0.25, 'white chocolate'], 'milk': [64, 'milk chocolate'], 'dark': [155, 'dark or semisweet chocolate'],
  'baking': [450, 'unsweetened baking chocolate'], 'cocoa-powder': [800, 'dry cocoa powder'], 'cocoa-mulch': [255, 'cocoa bean mulch'],
};

export const chocolateToxicity: Engine = {
  id: 'home-chocolate-dog',
  params: {
    dogWeight: num('The dog\'s weight.'),
    weightUnit: { type: 'enum', values: ['kg', 'lb'], default: 'kg', description: 'Unit of the dog\'s weight.' },
    chocolate: { type: 'enum', values: Object.keys(CHOCOLATE), default: 'milk', description: 'What was eaten: white, milk, dark (semisweet), baking (unsweetened), cocoa-powder or cocoa-mulch.' },
    amount: num('How much was eaten.'),
    amountUnit: { type: 'enum', values: ['g', 'oz'], default: 'g', description: 'Unit of the amount.' },
  },
  run({ dogWeight, weightUnit, chocolate, amount, amountUnit }) {
    positive('dogWeight', dogWeight); positive('amount', amount);
    const kg = weightUnit === 'kg' ? dogWeight : dogWeight * LB;
    need(kg >= 0.2 && kg <= 150, `A dog weighs from about 0.2 kg (a newborn toy-breed puppy) to 150 kg (the heaviest mastiffs), or 0.4 to 330 lb; ${roundTo(dogWeight, 3)} ${weightUnit} is outside that, so check the weight and its unit`);
    const oz = amountUnit === 'oz' ? amount : amount / 28.349523125;
    const [perOz, label] = CHOCOLATE[chocolate]!;
    const mg = perOz * oz;
    const dose = mg / kg;
    const level = dose >= 60 ? 'severe: seizures and heart rhythm problems are possible'
      : dose >= 40 ? 'serious: heart effects (racing heart, abnormal rhythm) are likely'
        : dose >= 20 ? 'mild to moderate: vomiting, diarrhoea, thirst and restlessness are likely'
          : 'below the dose where signs usually appear, but a sensitive dog can still be affected';
    return out({
      methylxanthinesMg: roundTo(mg, 0), dosePerKg: `${roundTo(dose, 1)} mg/kg`, risk: level,
      action: 'Call your vet or a pet poison helpline now, even if your dog seems fine: signs can take 6 to 12 hours to appear, and the vet may want to make the dog vomit within the first hours.',
      note: `Counts ${label} as about ${perOz} mg of theobromine and caffeine per ounce; real chocolate varies a lot. Thresholds of 20, 40 and 60 mg/kg are from the Merck Veterinary Manual. This is an estimate, not veterinary advice.`,
    });
  },
};

// ----- love calculator (a joke) -----

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const ch of text) {
    hash ^= ch.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export const loveCalculator: Engine = {
  id: 'home-love-calculator',
  params: {
    name1: { type: 'string', required: true, description: 'First name.' },
    name2: { type: 'string', required: true, description: 'Second name.' },
  },
  run({ name1, name2 }) {
    const clean = (s: string) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const a = clean(name1);
    const b = clean(name2);
    if (!a || !b) throw new ToolError('Give two names');
    const [first, second] = [a, b].sort();
    const score = fnv1a(`${first}♥${second}`) % 101;
    const verdict = score >= 90 ? 'written in the stars' : score >= 70 ? 'a strong match' : score >= 50 ? 'worth a coffee' : score >= 30 ? 'friends first' : 'opposites attract, sometimes';
    return out({ score: `${score}%`, verdict, note: 'Just for fun: the score is a hash of the two names (the same in either order) and means nothing at all.' });
  },
};
