import { defineTool, type Tool } from '../registry.ts';
import { equationSolver, longDivision } from '../engines/calc/equations.ts';
import { functionTable, unitCircle } from '../engines/calc/plot.ts';
import { attendance, cgpa, finalGrade } from '../engines/calc/school.ts';
import { apy, childHeight, kitchen, ovulation, ringSize, shoeSize, sleep, todaysDate } from '../engines/calc/life.ts';
import { cbm, concrete, dimensionalWeight, paint, tiles } from '../engines/calc/build.ts';

export const numbersTools: Tool[] = [
  // Maths and school
  defineTool(equationSolver, { id: 'equation-solver', name: 'Equation Solver', category: 'utilities',
    description: 'Solve a linear or quadratic equation in one unknown, or a system of up to 6 linear equations, in exact fractions (surds for irrational roots), with the working step by step.',
    keywords: ['algebra', 'solve for x', 'linear equation', 'simultaneous equations', 'system of equations', 'quadratic', 'gaussian elimination'] }),
  defineTool(longDivision, { id: 'long-division', name: 'Long Division Calculator', category: 'utilities',
    description: 'Divide one number by another by long division, digit by digit, with the quotient, remainder, exact fraction and decimal (repeating digits in brackets) and every step written out.',
    keywords: ['division', 'remainder', 'quotient', 'show working', 'recurring decimal', 'bus stop'] }),
  defineTool(functionTable, { id: 'function-table', name: 'Function Table and Plot', category: 'utilities',
    description: 'Tabulate y = f(x) over a range of x at a fixed step, find where it crosses zero, and draw it as a plot; 2x and 3(x + 1) are read as products, |x| as the absolute value.',
    keywords: ['graph', 'plot', 'table of values', 'function', 'roots', 'zeros', 'svg'] }),
  defineTool(unitCircle, { id: 'unit-circle', name: 'Unit Circle Calculator', category: 'utilities',
    description: 'Sine, cosine, tangent and their reciprocals for an angle in degrees, radians or multiples of pi, exact (with surds) at every multiple of 15 degrees, plus quadrant, reference angle and an SVG diagram.',
    keywords: ['trigonometry', 'sin', 'cos', 'tan', 'special angles', 'radians', 'exact values'] }),
  defineTool(cgpa, { id: 'cgpa-to-percentage', name: 'CGPA to Percentage Calculator', category: 'utilities',
    description: 'Convert a CGPA to a percentage, or back, by a named rule: CBSE (× 9.5), AICTE and VTU ((CGPA - 0.75) × 10), University of Mumbai (7.1 × CGPI + 11) or a straight proportion.',
    keywords: ['cgpa', 'sgpa', 'gpa to percentage', 'cbse', 'aicte', 'vtu', 'percentage to cgpa', '9.5'] }),
  defineTool(attendance, { id: 'attendance-calculator', name: 'Attendance Calculator', category: 'utilities',
    description: 'Attendance percentage from classes attended and held, and either how many classes in a row you must attend to reach a target (75% by default) or how many you can miss and stay above it.',
    keywords: ['attendance percentage', '75 percent', 'bunk', 'classes to attend', 'classes to skip', 'lectures'] }),
  defineTool(finalGrade, { id: 'final-grade-calculator', name: 'Final Grade Calculator', category: 'utilities',
    description: 'Score needed on a final exam to reach a target overall grade, (target - current × (1 - weight)) / weight, with the overall grade if you score 100% or 0% on it.',
    keywords: ['final exam', 'grade needed', 'what do i need', 'weighted grade', 'course grade'] }),

  // Dates and everyday
  defineTool(todaysDate, { id: 'todays-date', name: 'Today\'s Date', category: 'utilities',
    description: 'Today\'s date (in your time zone or any other), or any date you give, written in ISO, US, day/month/year and long forms, with its weekday, ISO week, quarter and day of the year.',
    keywords: ['current date', 'what is the date', 'date today', 'day of year', 'date formats', 'mm/dd/yyyy', 'dd/mm/yyyy'] }),
  defineTool(sleep, { id: 'sleep-calculator', name: 'Sleep Calculator', category: 'utilities',
    description: 'Bedtimes for a wake-up time, or wake-up times for a bedtime, that fit whole 90-minute sleep cycles after the time it takes to fall asleep; a rule of thumb, as real cycles vary.',
    keywords: ['bedtime', 'wake up time', 'sleep cycles', 'rem', 'when should i sleep', 'nap'] }),
  defineTool(ovulation, { id: 'ovulation-calculator', name: 'Ovulation Calculator', category: 'utilities',
    description: 'Estimated ovulation day, fertile window and next period for the coming cycles from the first day of the last period and the usual cycle length, by the calendar method; not medical advice.',
    keywords: ['fertile window', 'fertility', 'period', 'menstrual cycle', 'luteal phase', 'conceive'] }),
  defineTool(childHeight, { id: 'child-height-predictor', name: 'Child Height Predictor', category: 'utilities',
    description: 'Estimate a child\'s adult height from the parents\' heights by the mid-parental method (their average plus 6.5 cm for a boy, minus 6.5 cm for a girl), with the usual ±8.5 cm range.',
    keywords: ['height calculator', 'how tall will my child be', 'adult height', 'mid-parental height', 'kid height'] }),

  // Kitchen, money and sizes
  defineTool(kitchen, { id: 'grams-to-cups', name: 'Grams to Cups Converter', category: 'utilities',
    description: 'Convert between grams, ounces and pounds and cups, spoons and millilitres for a named ingredient (flour, sugar, butter, rice, oats and more), using typical grams per level US cup.',
    keywords: ['baking', 'cooking', 'flour', 'sugar', 'butter', 'cups to grams', 'tablespoons', 'recipe'] }),
  defineTool(apy, { id: 'apy-calculator', name: 'APY Calculator', category: 'utilities',
    description: 'Convert a nominal annual rate (APR) to the annual percentage yield, APY = (1 + APR/n)^n - 1, or back, for any compounding from yearly to continuous, with the APY at each frequency.',
    keywords: ['annual percentage yield', 'apr to apy', 'effective annual rate', 'ear', 'compounding', 'savings rate'] }),
  defineTool(shoeSize, { id: 'shoe-size', name: 'Shoe Size Converter', category: 'utilities',
    description: 'Convert a shoe size between US, UK, EU and Japanese (foot length in cm) for men, women or children, by the standard last-length formulas, rounded to the nearest half size; or list the whole size chart of a fit, with your size marked.',
    keywords: ['shoe size chart', 'us to eu', 'uk to us', 'eu to uk', 'mondopoint', 'foot length', 'kids shoe size'] }),
  defineTool(ringSize, { id: 'ring-size', name: 'Ring Size Converter', category: 'utilities',
    description: 'Convert a ring size between US, UK letters, EU and Japanese sizes, and to and from the inside diameter or circumference in millimetres; or list the whole ring size chart, with your size marked.',
    keywords: ['ring size chart', 'finger size', 'ring diameter', 'ring circumference', 'uk ring size', 'us ring size'] }),

  // Home and shipping
  defineTool(concrete, { id: 'concrete-calculator', name: 'Concrete Calculator', category: 'utilities',
    description: 'Concrete for a slab, footing or round column in cubic metres, yards and feet, with extra for waste and the number of pre-mixed bags (20 to 30 kg or 40 to 80 lb).',
    keywords: ['cubic yards', 'slab', 'footing', 'post hole', 'bags of concrete', 'cement'] }),
  defineTool(paint, { id: 'paint-calculator', name: 'Paint Calculator', category: 'utilities',
    description: 'Paint for a room or a wall area, less doors and windows, for a number of coats at a stated coverage, in litres or US gallons and whole tins.',
    keywords: ['how much paint', 'litres of paint', 'gallons of paint', 'wall paint', 'room', 'coats'] }),
  defineTool(tiles, { id: 'tile-calculator', name: 'Tile Calculator', category: 'utilities',
    description: 'Tiles needed to cover a floor or wall, allowing for grout joints and a waste percentage, with boxes and an estimate of grout in kilograms.',
    keywords: ['floor tiles', 'wall tiles', 'how many tiles', 'grout', 'tiling', 'waste'] }),
  defineTool(dimensionalWeight, { id: 'dimensional-weight', name: 'Dimensional Weight Calculator', category: 'utilities',
    description: 'Volumetric (dimensional) weight of a parcel, length × width × height / divisor (5000 for cm and kg, 139 for inches and pounds, or your carrier\'s), and the chargeable weight.',
    keywords: ['volumetric weight', 'dim weight', 'courier', 'shipping', 'chargeable weight', 'parcel'] }),
  defineTool(cbm, { id: 'cbm-calculator', name: 'CBM Calculator', category: 'utilities',
    description: 'Cubic metres (CBM) and cubic feet of cartons for freight, the total weight and LCL chargeable units, and how far they fill 20 ft, 40 ft and 40 ft high-cube containers.',
    keywords: ['cubic meter', 'cubic metre', 'shipping volume', 'container loading', 'freight', 'lcl', 'carton'] }),
];
