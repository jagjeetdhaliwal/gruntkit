import type { Examples } from './types.ts';

// Worked by hand (a calculator and the formulas in the engines' notes) unless a source says otherwise.
const HAND = 'worked by hand';

export const homeExamples: Examples = {
  // Building and DIY
  'flooring-calculator': [
    { title: 'a 5 × 4 m room, boxes of 2.2 m²', args: { length: 5, width: 4, boxCoverage: 2.2, pricePerBox: 30 }, expect: { data: { floorArea: 20, withWaste: 22, boxes: 10, cost: 300 } }, source: '20 × 1.1 / 2.2' },
    { title: 'area or sides, not both', args: { length: 5, width: 4, area: 20 }, expect: { error: 'not both' } },
  ],
  'mulch-calculator': [
    { title: 'a 10 × 2 m bed, 7.5 cm deep', args: { length: 10, width: 2, depth: 7.5 }, expect: { contains: ['cubicMetres: 1.5', 'cubicYards: 1.962', 'bags: 30'], data: { tonnes: 0.6 } }, source: '1.5 m³ / 0.764555 m³ a yard; 1500 L / 50 L' },
    { title: 'imperial, 2 ft³ bags', args: { units: 'imperial', length: 20, width: 10, depth: 3 }, expect: { data: { cubicFeet: 50, cubicYards: 1.852, bags: 25 } }, source: '200 ft² × 0.25 ft; / 27' },
    { title: 'cubic yards of fill for a 12 × 10 ft area, 4 in deep', args: { units: 'imperial', material: 'none', length: 12, width: 10, depth: 4 }, expect: { data: { cubicFeet: 40, cubicYards: 1.481 } }, source: '120 ft² × 1/3 ft = 40 ft³; / 27' },
  ],
  'roofing-calculator': [
    { title: 'a 40 × 30 ft footprint at 6/12', args: { units: 'imperial', length: 40, width: 30 }, expect: { data: { roofArea: 1341.64, withWaste: 1475.8, squares: 14.76, bundles: 45 } }, source: '1200 × √1.25 × 1.1; × 3 bundles a square' },
  ],
  'roof-pitch': [
    { title: '6 in 12, 24 ft span, 1 ft overhang', args: { rise: 6, run: 12, span: 24, overhang: 1 }, expect: { data: { pitch: '6/12', angleDegrees: 26.57, percentSlope: 50, rafterLength: 14.534, ridgeHeight: 6 } }, source: '13 × √1.25' },
    { title: 'from an angle', args: { angle: 30 }, expect: { data: { pitch: '6.93/12', percentSlope: 57.74 } }, source: 'tan 30° × 12' },
  ],
  'drywall-calculator': [
    { title: 'a 12 × 10 ft room with a door and a window', args: { units: 'imperial', roomLength: 12, roomWidth: 10, wallHeight: 8, doors: 1, windows: 1 }, expect: { data: { boardArea: 317, sheets: 11, screws: 352 } }, source: '(352 - 35) × 1.1 / 32' },
  ],
  'wallpaper-calculator': [
    { title: 'a 4 × 3 m room, plain paper', args: { roomLength: 4, roomWidth: 3, wallHeight: 2.4 }, expect: { data: { strips: 27, stripsPerRoll: 4, rollsWithoutSpare: 7, rolls: 8 } }, source: '1400 / 53 = 26.4 strips; 1005 / 250 = 4 a roll' },
    { title: 'with a 64 cm repeat', args: { roomLength: 4, roomWidth: 3, wallHeight: 2.4, patternRepeat: 64 }, expect: { data: { dropLength: '256 cm', stripsPerRoll: 3, rollsWithoutSpare: 9 } }, source: '250 cm rounded up to 4 × 64' },
  ],
  'brick-calculator': [
    { title: 'a 5 × 2 m single-skin wall of UK bricks', args: { wallLength: 5, wallHeight: 2 }, expect: { data: { perSquareMetre: 59.26, withoutWaste: 593, bricks: 623, mortarCubicMetres: 0.176 } }, source: '1 / (0.225 × 0.075) per m²' },
  ],
  'fence-calculator': [
    { title: '30 m with 9 cm pickets and 2 cm gaps', args: { length: 30, picketWidth: 9, picketGap: 2 }, expect: { data: { posts: 14, sections: 13, rails: 26, pickets: 273 } }, source: '30 / 2.4 = 12.5 sections; 3000 / 11' },
  ],
  'deck-calculator': [
    { title: 'a 4 × 3 m deck', args: { length: 4, width: 3 }, expect: { data: { boardRows: 21, boards: 26, joists: 11, screws: 462 } }, source: '3 / 0.145 = 20.7 rows; 84 m × 1.1 / 3.6' },
  ],
  'stair-calculator': [
    { title: '2.6 m floor to floor', args: { totalRise: 2600 }, expect: { data: { risers: 14, riserHeight: '185.71 mm', treads: 13, totalRun: '3250 mm', angleDegrees: 36.6 } }, source: '2600 / 190 = 13.7, so 14 risers' },
  ],
  'board-foot': [
    { title: 'ten 2 × 6 × 8 ft boards at 4.50', args: { thickness: 2, width: 6, length: 8, quantity: 10, pricePerBoardFoot: 4.5 }, expect: { data: { boardFeetEach: 8, boardFeet: 80, cost: 360, cubicMetres: 0.18878 } }, source: '2 × 6 × 8 / 12' },
  ],

  // Around the house
  'btu-calculator': [
    { title: '380 ft², sunny, three people', args: { area: 380, unit: 'ft2', sun: 'sunny', people: 3 }, expect: { data: { baseFromChart: 9000, btuPerHour: 10500 } }, source: 'ENERGY STAR chart: 9000 × 1.1 + 600' },
    { title: '20 m²', args: { area: 20 }, expect: { data: { areaFt2: 215.3, btuPerHour: 6000 } }, source: 'ENERGY STAR chart, 150 to 250 ft²' },
  ],
  'pool-volume': [
    { title: 'a sloping 10 × 5 m pool and a chlorine dose', args: { length: 10, width: 5, depth: 1.2, deepEnd: 2, raiseChlorinePpm: 2 }, expect: { data: { litres: 80000, usGallons: 21134, availableChlorineGrams: 160, dose: '1.28 L of liquid chlorine (12.5% sodium hypochlorite)' } }, source: '10 × 5 × 1.6 m³; 80000 × 2 / 1000 g' },
    { title: 'a 24 ft round pool, 4 ft deep', args: { shape: 'round', unit: 'ft', length: 24, depth: 4 }, expect: { data: { usGallons: 13536, litres: 51241 } }, source: 'π × 12² × 4 × 7.48052' },
    { title: 'an aquarium in cm', args: { unit: 'cm', length: 100, width: 40, depth: 50 }, expect: { data: { litres: 200 } }, source: HAND },
  ],
  'solar-panel-calculator': [
    { title: '900 kWh a month at 4.5 sun hours', args: { monthlyKwh: 900, sunHours: 4.5, costPerWatt: 2.75, electricityPrice: 0.15, incentivePercent: 30 }, expect: { data: { panels: 20, systemSizeKw: 8, annualProductionKwh: 11300, annualSavings: 1620, netCost: 15400, paybackYears: 9.5 } }, source: '10800 / (4.5 × 365 × 0.86) = 7.65 kW' },
  ],
  'tv-size-distance': [
    { title: 'a 65 inch TV', args: { size: 65 }, expect: { data: { cinemaThx40: '1.98 m', mixedSmpte30: '2.69 m', detailLimit4k: '1.29 m' } }, source: 'width 1.439 m / (2 tan 15°)' },
    { title: 'sitting 2.5 m away', args: { distance: 2.5 }, expect: { data: { mixedSmpte30: '61 in', cinemaThx40: '82 in' } }, source: HAND },
  ],
  'rent-split-by-room': [
    { args: { rent: 2000, rooms: 'Sam 14\nAlex 10\nJo 12' }, expect: { text: 'Sam: 722.22 (36.11%)\nAlex: 611.11 (30.56%)\nJo: 666.67 (33.33%)\ntotal: 2000.00\n50% of the rent is split equally per person for the shared spaces; the rest by bedroom area.' }, source: 'Sam: 1/6 + 0.5 × 14/36 of 2000' },
    { title: 'leftover cents go somewhere', args: { rent: 1000, rooms: 'A 10\nB 10\nC 10' }, expect: { contains: ['A: 333.34', 'B: 333.33', 'total: 1000.00'] }, source: HAND },
  ],
  'power-converter': [
    { title: 'a 3 kW heater on 230 V', args: { watts: 3000, volts: 230 }, expect: { data: { amps: 13.043, kva: 3, continuousLoadAmps: 16.3 } }, source: '3000 / 230' },
    { title: '10 kVA three-phase at 400 V', args: { kva: 10, volts: 400, phase: 'three', powerFactor: 0.8 }, expect: { data: { watts: 8000, amps: 14.434 } }, source: '10000 / (√3 × 400)' },
    { title: 'two values only', args: { watts: 100 }, expect: { error: 'exactly two' } },
  ],
  'fuel-economy-converter': [
    { title: '30 US mpg', args: { value: 30 }, expect: { data: { mpgUk: 36.03, litresPer100km: 7.84, kmPerLitre: 12.754 } }, source: '30 × 1.609344 / 3.785411784 km/L' },
    { title: '5 L/100 km', args: { value: 5, from: 'l-per-100km' }, expect: { data: { mpgUs: 47.04, mpgUk: 56.5 } }, source: HAND },
  ],

  // Kitchen
  'oven-temperature': [
    { title: '180 °C', args: { value: '180' }, expect: { data: { fahrenheit: 356, fanCelsius: 160, gasMark: '4', description: 'moderate' } }, source: '180 × 9/5 + 32' },
    { title: 'gas mark ½', args: { value: '1/2', from: 'gas-mark' }, expect: { data: { fahrenheit: 250, celsius: 121 } }, source: 'gas mark table' },
    { title: 'a fan-oven recipe', args: { value: '160', from: 'fan-C' }, expect: { data: { celsius: 180 } }, source: HAND },
  ],
  'baking-pan-converter': [
    { title: 'an 8 inch round as a square', args: { fromSize: 8 }, expect: { data: { recipeArea: '50.27 in2', sameArea: { square: '7.09 in a side' } } }, source: '√(16π)' },
    { title: 'an 8 inch round recipe in a 9 × 13 tin', args: { fromSize: 8, toShape: 'rectangle', toSize: 9, toSize2: 13 }, expect: { data: { scaleRecipeBy: 2.328 } }, source: '117 / 50.27' },
  ],
  'roast-time': [
    { title: 'a 6 kg turkey', args: { weight: 6 }, expect: { data: { minutesFrom: 180, minutesTo: 225, weightLb: 13.23 } }, source: 'USDA FSIS chart, 12 to 14 lb unstuffed: 3 to 3¾ hours' },
    { title: 'stuffed', args: { weight: 6, stuffed: true }, expect: { data: { time: '3 h 30 min to 4 h 00 min' } }, source: 'USDA FSIS chart, 12 to 14 lb stuffed' },
    { title: '2 kg of beef, medium', args: { meat: 'beef', weight: 2 }, expect: { data: { minutes: 108 } }, source: '44 × 2 + 20' },
  ],
  'bakers-percentage': [
    { title: 'a sourdough loaf', args: { ingredients: 'bread flour 1000\nwater 700\nsalt 20\nstarter 200' }, expect: { contains: ['water: 700 g (70%)', 'flour: 1000 g; dough: 1920 g', 'hydration: 70%; with the starter\'s flour and water: 72.73%'] }, source: '(700 + 100) / (1000 + 100)' },
    { title: 'percentages to grams', args: { ingredients: 'flour 100%\nwater 65%\nsalt 2%\nyeast 1%', flourWeight: 500 }, expect: { data: { dough: 840, ingredients: [{ name: 'flour', grams: 500, percent: 100 }, { name: 'water', grams: 325, percent: 65 }, { name: 'salt', grams: 10, percent: 2 }, { name: 'yeast', grams: 5, percent: 1 }] } }, source: HAND },
    { title: 'from a dough weight', args: { ingredients: 'flour 100%\nwater 70%\nsalt 2%', doughWeight: 1720 }, expect: { data: { flour: 1000 } }, source: '1720 / 1.72' },
  ],
  'pizza-dough': [
    { title: 'four 250 g balls', args: {}, expect: { data: { flour: 595.6, water: 387.1, salt: 14.9, yeast: 2.4, totalDough: 1000 } }, source: '1000 / 1.679 g of flour' },
  ],
  'coffee-ratio': [
    { title: '30 g for a pour-over', args: { coffee: 30 }, expect: { data: { water: 480, ratio: '1:16' } }, source: '30 × 16' },
    { title: 'a French press from 500 g of water', args: { method: 'french-press', water: 500 }, expect: { data: { coffee: 33.3 } }, source: '500 / 15' },
  ],

  // Sizes
  'clothing-size-converter': [
    { title: 'a UK 10 dress', args: { size: 10, from: 'uk' }, expect: { data: { us: 6, eu: 36, fr: 38, it: 42, jp: 9 } }, source: 'standard women\'s size chart' },
    { title: 'a 40 inch suit', args: { category: 'men-suits', size: 40 }, expect: { data: { eu: 50 } }, source: 'chest + 10' },
    { title: 'a 41 cm collar', args: { category: 'men-shirts', size: 41, from: 'eu' }, expect: { data: { us: 16 } }, source: HAND },
    { title: 'off the chart', args: { size: 7, from: 'uk' }, expect: { error: 'is not a UK women\'s size' } },
  ],
  'bra-size-calculator': [
    { title: 'measured 31 and 36 inches', args: { underbust: 31, bust: 36 }, expect: { data: { uk: '32D', eu: '70D', fr: '85D', au: '10D', sisterSizesUk: ['30DD', '34C'] } }, source: 'band 32; 4 inches = D' },
    { title: 'an EU 75C', args: { size: '75C', from: 'eu' }, expect: { data: { uk: '34C', us: '34C', au: '12C' } }, source: HAND },
  ],
  'paper-sizes': [
    { title: 'A4', args: {}, expect: { data: { millimetres: '210 × 297', inches: '8.27 × 11.69', points: '595.28 × 841.89', pixels: '2480 × 3508 at 300 dpi' } }, source: 'ISO 216' },
    { title: 'Letter, landscape, at 96 dpi', args: { size: 'letter', dpi: 96, orientation: 'landscape' }, expect: { data: { points: '792 × 612', pixels: '1056 × 816 at 96 dpi' } }, source: HAND },
    { title: 'JIS B5 is not ISO B5', args: { size: 'JIS B5' }, expect: { data: { millimetres: '182 × 257' } }, source: 'JIS P 0138' },
  ],

  // Pets and fun
  'dog-age': [
    { title: 'a five-year-old medium dog', args: { age: 5 }, expect: { data: { humanYears: 39, epigeneticHumanYears: 56.8 } }, source: '24 + 3 × 5; 16 ln 5 + 31' },
  ],
  'cat-age': [
    { args: { age: 8 }, expect: { data: { humanYears: 48, lifeStage: 'mature adult (7 to 10 years)' } }, source: '24 + 6 × 4' },
    { title: 'a three-month kitten', args: { age: 0.25 }, expect: { data: { humanYears: 4 } }, source: 'AAHA/AAFP chart' },
  ],
  'dog-food-calculator': [
    { title: 'a 20 kg neutered dog', args: { weight: 20, kcalPerKg: 3600, kcalPerCup: 380 }, expect: { data: { restingKcal: 662, dailyKcal: 1059, gramsPerDay: 265, cupsPerDay: 2.51 } }, source: '70 × 20^0.75 × 1.6, 90% from food' },
  ],
  'pet-due-date': [
    { title: 'a dog mated on 1 March', args: { matingDate: '2026-03-01', asOf: '2026-04-01' }, expect: { data: { dueDate: '2026-05-03', earliest: '2026-04-28', latest: '2026-05-08', daysToGo: 32 } }, source: '1 March + 63 days' },
  ],
  'chocolate-toxicity-dog': [
    { title: '100 g of milk chocolate, 10 kg dog', args: { dogWeight: 10, amount: 100 }, expect: { contains: ['dosePerKg: 22.6 mg/kg', 'mild to moderate', 'Call your vet'] }, source: '64 mg/oz × 3.527 oz / 10 kg' },
    { title: 'dark chocolate', args: { dogWeight: 10, amount: 100, chocolate: 'dark' }, expect: { data: { dosePerKg: '54.7 mg/kg' } }, source: HAND },
  ],
  'love-calculator': [
    { args: { name1: 'Romeo', name2: 'Juliet' }, expect: { data: { score: '26%' } } },
    { title: 'order and case do not matter', args: { name1: 'juliet', name2: 'ROMEO' }, expect: { data: { score: '26%' } } },
  ],
};
