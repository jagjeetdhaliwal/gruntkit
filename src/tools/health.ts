import { defineTool, type Tool } from '../registry.ts';
import { a1c, bloodSugar, idealWeight, leanBodyMass, macros, protein, quitSmoking, waistRatios, waterIntake } from '../engines/health/body.ts';
import { caloriesBurned, cyclingPower, heartRateZones, oneRepMax, powerliftingScore, racePredictor, stepsToDistance, vo2Max } from '../engines/health/fitness.ts';
import { dueDate } from '../engines/health/pregnancy.ts';
import { growthPercentile } from '../engines/health/growth.ts';

// Health, nutrition, fitness, pregnancy and child growth. Estimates, not medical advice.
export const healthTools: Tool[] = [
  // Body and nutrition
  defineTool(macros, { id: 'macro-calculator', name: 'Macro Calculator', category: 'utilities',
    description: 'Split daily calories into grams of protein, carbs and fat for a balanced, high-protein, low-carb, keto or custom diet, per day and per meal.',
    keywords: ['macros', 'protein carbs fat', 'iifym', 'keto macros', 'diet'] }),
  defineTool(protein, { id: 'protein-calculator', name: 'Protein Intake Calculator', category: 'utilities',
    description: 'Daily protein in grams from body weight: the 0.8 g/kg RDA, or published ranges for older adults, athletes and muscle gain.',
    keywords: ['protein per day', 'grams of protein', 'g/kg', 'muscle gain'] }),
  defineTool(idealWeight, { id: 'ideal-weight', name: 'Ideal Weight Calculator', category: 'utilities',
    description: 'Ideal body weight by the Robinson, Miller, Devine and Hamwi formulas, with the healthy BMI weight range for your height.',
    keywords: ['ideal body weight', 'ibw', 'devine', 'robinson', 'healthy weight'] }),
  defineTool(leanBodyMass, { id: 'lean-body-mass', name: 'Lean Body Mass Calculator', category: 'utilities',
    description: 'Lean body mass from height and weight by the Boer, James and Hume formulas, or exactly from a body fat percentage.',
    keywords: ['lbm', 'fat-free mass', 'boer formula', 'body composition'] }),
  defineTool(waistRatios, { id: 'waist-hip-ratio', name: 'Waist-to-Hip and Waist-to-Height Ratio Calculator', category: 'utilities',
    description: 'Waist-to-hip and waist-to-height ratios with the WHO and NICE risk cut-offs, and what your waist alone indicates.',
    keywords: ['whr', 'whtr', 'waist circumference', 'belly fat', 'health risk'] }),
  defineTool(waterIntake, { id: 'water-intake', name: 'Water Intake Calculator', category: 'utilities',
    description: 'How much to drink a day from the EFSA adequate intake, adding exercise and hot weather, in litres, glasses and fluid ounces.',
    keywords: ['how much water', 'hydration', 'litres a day', 'daily water'] }),
  defineTool(bloodSugar, { id: 'blood-sugar-converter', name: 'Blood Sugar Converter (mmol/L and mg/dL)', category: 'utilities',
    description: 'Convert a blood glucose reading between mmol/L and mg/dL (1 mmol/L = 18.0156 mg/dL); for information, not medical advice.',
    keywords: ['glucose', 'mmol to mg/dl', 'mg/dl to mmol', 'diabetes', 'blood glucose'] }),
  defineTool(a1c, { id: 'a1c-converter', name: 'A1C to Average Glucose Converter', category: 'utilities',
    description: 'Convert HbA1c between % and mmol/mol and to estimated average glucose (ADAG: 28.7 × A1C − 46.7), with the ADA ranges.',
    keywords: ['hba1c', 'eag', 'estimated average glucose', 'mmol/mol', 'diabetes'] }),
  defineTool(quitSmoking, { id: 'quit-smoking-savings', name: 'Quit Smoking Savings Calculator', category: 'utilities',
    description: 'Money saved and cigarettes not smoked since you stopped, and what stopping saves a week, month, year and decade.',
    keywords: ['stop smoking', 'money saved', 'cigarettes', 'smoke free'] }),

  // Fitness
  defineTool(heartRateZones, { id: 'heart-rate-zones', name: 'Heart Rate Zone Calculator', category: 'utilities',
    description: 'Five training heart-rate zones, including zone 2, from your age or maximum heart rate, by percent of maximum or the Karvonen method.',
    keywords: ['zone 2', 'max heart rate', 'karvonen', 'training zones', 'bpm'] }),
  defineTool(vo2Max, { id: 'vo2-max', name: 'VO2 Max Calculator', category: 'utilities',
    description: 'Estimate VO2 max from the Cooper 12-minute run, the Rockport one-mile walk or the ratio of maximum to resting heart rate.',
    keywords: ['vo2max', 'aerobic fitness', 'cooper test', 'rockport walk', 'cardio fitness'] }),
  defineTool(oneRepMax, { id: 'one-rep-max', name: 'One-Rep Max (1RM) Calculator', category: 'utilities',
    description: 'Estimate a one-rep max from a weight and reps by Epley, Brzycki and five other formulas, with training loads from 50 to 95%.',
    keywords: ['1rm', 'max lift', 'epley', 'brzycki', 'strength'] }),
  defineTool(powerliftingScore, { id: 'powerlifting-score', name: 'Wilks, DOTS and IPF GL Calculator', category: 'utilities',
    description: 'Powerlifting scores that compare lifters of different bodyweights: Wilks, DOTS and IPF GL points for a total or a bench press.',
    keywords: ['wilks', 'dots', 'ipf gl points', 'powerlifting', 'strength score'] }),
  defineTool(caloriesBurned, { id: 'calories-burned', name: 'Calories Burned Calculator', category: 'utilities',
    description: 'Calories burned by an activity from its MET value (Compendium of Physical Activities), your weight and the minutes.',
    keywords: ['met', 'exercise calories', 'workout', 'running calories', 'walking calories'] }),
  defineTool(stepsToDistance, { id: 'steps-to-distance', name: 'Steps to Distance Calculator', category: 'utilities',
    description: 'Turn steps into kilometres, miles, minutes and calories from your height or measured step length.',
    keywords: ['10000 steps', 'steps to km', 'steps to miles', 'pedometer', 'stride length'] }),
  defineTool(racePredictor, { id: 'race-time-predictor', name: 'Race Time Predictor', category: 'utilities',
    description: 'Predict race times from a recent result with Riegel\'s formula: 5K, 10K, half marathon, marathon or any distance, with paces.',
    keywords: ['marathon time', 'riegel', 'race prediction', 'half marathon', '10k time'] }),
  defineTool(cyclingPower, { id: 'cycling-power', name: 'Cycling Power and Speed Calculator', category: 'utilities',
    description: 'Watts needed for a speed, or the speed for your watts, from weight, gradient, drag, rolling resistance and wind.',
    keywords: ['watts', 'cycling speed', 'power to weight', 'climbing', 'cda'] }),

  // Pregnancy and children
  defineTool(dueDate, { id: 'due-date-calculator', name: 'Pregnancy Due Date Calculator', category: 'utilities',
    description: 'Due date, week of pregnancy, trimester and likely conception date from the last period, conception, an IVF transfer or a due date.',
    keywords: ['due date', 'pregnancy calculator', 'how many weeks pregnant', 'naegele', 'ivf due date'] }),
  defineTool(growthPercentile, { id: 'baby-growth-percentile', name: 'Child Growth Percentile Calculator', category: 'utilities',
    description: 'Weight, length or height, head and BMI percentiles for a child from birth to 20 years, from the CDC growth charts.',
    keywords: ['growth chart', 'baby percentile', 'weight percentile', 'height percentile', 'cdc'] }),
];
