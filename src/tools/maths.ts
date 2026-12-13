import { defineTool, type Tool } from '../registry.ts';
import {
  bigNumber, binaryCalculator, percentError, primeFactorization, rounding, scientificNotation, significantFigures, squareRoot, summation,
} from '../engines/calc/numeric.ts';
import { complexCalculator, matrixCalculator, polynomialRoots, sequenceCalculator, vectorCalculator } from '../engines/calc/algebra.ts';
import { normalDistribution, probabilityCalculator, zScore } from '../engines/calc/probability.ts';
import { mathWorksheet, multiplicationTable } from '../engines/calc/teach.ts';
import { area, distanceMidpoint, pythagorean, slope, solid, triangle } from '../engines/calc/geometry.ts';
import { derivative, integral, limit, rewrite } from '../engines/calc/cas.ts';

// Maths for school and work: numbers, geometry, algebra, statistics and practice sheets.
export const mathsTools: Tool[] = [
  // Numbers
  defineTool(summation, { id: 'summation-calculator', name: 'Summation (Sigma) Calculator', category: 'utilities',
    description: 'Add up a series Σ f(n) from one whole number to another, exactly in fractions when every term is rational (floating point otherwise), with the first terms written out.',
    keywords: ['sigma notation', 'sum of series', 'series calculator', 'sum of squares', 'partial sum', 'Σ'] }),
  defineTool(squareRoot, { id: 'square-root-calculator', name: 'Square Root Calculator', category: 'utilities',
    description: 'Square, cube or any n-th root in simplest radical form (√72 = 6√2) with the prime-factor working, and its decimal value to as many digits as you ask for, exactly.',
    keywords: ['simplify square root', 'radical form', 'surd', 'cube root', 'nth root', 'simplest radical form', 'sqrt'] }),
  defineTool(rounding, { id: 'rounding-calculator', name: 'Rounding Calculator', category: 'utilities',
    description: 'Round a number to decimal places, to tens or hundreds, or to the nearest 0.05 or any step, by half-up, half-even (banker\'s) or another rule, exactly, with the deciding digit explained.',
    keywords: ['round to 2 decimal places', 'round to nearest', 'nearest 0.05', 'bankers rounding', 'round half even', 'decimal places', 'round to nearest ten'] }),
  defineTool(significantFigures, { id: 'significant-figures', name: 'Significant Figures Calculator', category: 'utilities',
    description: 'Count the significant figures in a number with the rule for each zero, round to n significant figures, or work out a sum or product by the significant-figure rules step by step.',
    keywords: ['sig figs', 'sig fig calculator', 'significant digits', 'chemistry', 'round to significant figures', 'precision'] }),
  defineTool(scientificNotation, { id: 'scientific-notation', name: 'Scientific Notation Converter', category: 'utilities',
    description: 'Write a number in scientific notation (6.022 × 10^23), E notation, engineering notation with its SI prefix, and in full decimal form, keeping or setting its significant figures exactly.',
    keywords: ['standard form', 'e notation', 'engineering notation', 'exponent', 'powers of ten', 'standard index form'] }),
  defineTool(percentError, { id: 'percent-error', name: 'Percent Error Calculator', category: 'utilities',
    description: 'Percent error of a measurement, |measured - accepted| / |accepted| × 100, with the signed error, the absolute error and the working, for lab reports.',
    keywords: ['percentage error', 'experimental error', 'relative error', 'lab report', 'accuracy'] }),
  defineTool(primeFactorization, { id: 'prime-factorization', name: 'Prime Factorisation Calculator', category: 'utilities',
    description: 'Break a whole number of up to 40 digits into prime factors (360 = 2^3 × 3^2 × 5) with the factor-tree divisions, its divisors, how many there are and their sum. Primes are proved prime; a part whose prime factors all have more than about 12 digits (such as a product of two 20-digit primes) is reported as composite but not split.',
    keywords: ['prime factors', 'factor tree', 'prime factorization', 'factors of', 'divisors', 'factorise'] }),
  defineTool(bigNumber, { id: 'big-number-calculator', name: 'Big Number Calculator', category: 'utilities',
    description: 'Exact arithmetic on numbers of any length: + - × ÷, powers, factorials, mod, gcd and nCr on whole numbers, decimals and fractions, with no rounding; fractions also come as decimals.',
    keywords: ['arbitrary precision', 'large number calculator', 'bigint', 'exact calculator', 'high precision', '100 digits'] }),
  defineTool(binaryCalculator, { id: 'binary-calculator', name: 'Binary Calculator', category: 'utilities',
    description: 'Add, subtract, multiply or divide binary, octal or hex numbers, or apply AND, OR, XOR, NOT and shifts, exactly at any length; shows the answer in every base and the column addition with carries.',
    keywords: ['binary addition', 'hex calculator', 'binary subtraction', 'bitwise calculator', 'octal calculator', 'add binary numbers'] }),

  // Geometry
  defineTool(slope, { id: 'slope-calculator', name: 'Slope Calculator', category: 'utilities',
    description: 'Slope of the line through two points (or a point and a slope) as an exact fraction, with its equation in slope-intercept, point-slope and standard form, both intercepts and the angle.',
    keywords: ['gradient', 'line equation', 'y = mx + b', 'rise over run', 'equation of a line', 'two points', 'slope intercept form'] }),
  defineTool(distanceMidpoint, { id: 'distance-midpoint', name: 'Distance and Midpoint Calculator', category: 'utilities',
    description: 'Distance between two points in 2D or 3D, exactly in surd form (√52 = 2√13) and as a decimal, and the midpoint, with the working shown.',
    keywords: ['distance formula', 'midpoint formula', 'distance between two points', 'coordinate geometry', 'length of a line segment'] }),
  defineTool(pythagorean, { id: 'pythagorean-calculator', name: 'Pythagorean Theorem Calculator', category: 'utilities',
    description: 'Find the missing side of a right-angled triangle from the other two, a² + b² = c², exactly in surd form and as a decimal, with the angles, area, perimeter and working.',
    keywords: ['pythagoras', 'hypotenuse calculator', 'right triangle', 'a2 + b2 = c2', 'missing side', 'pythagorean triple'] }),
  defineTool(triangle, { id: 'triangle-calculator', name: 'Triangle Calculator', category: 'utilities',
    description: 'Solve any triangle from three sides and angles (SSS, SAS, ASA, AAS or the ambiguous SSA case) by the laws of sines and cosines: every side and angle, area, perimeter, type, heights and a diagram.',
    keywords: ['triangle solver', 'law of sines', 'law of cosines', 'sine rule', 'cosine rule', 'missing angle', 'trigonometry'] }),
  defineTool(area, { id: 'area-calculator', name: 'Area Calculator', category: 'utilities',
    description: 'Area and perimeter of a square, rectangle, triangle, circle, sector, ellipse, trapezoid, rhombus, regular polygon or ring, exactly in terms of π and surds where it can, with the formula.',
    keywords: ['area of a circle', 'area of a triangle', 'trapezoid area', 'perimeter', 'shapes', 'heron formula', 'sector area'] }),
  defineTool(solid, { id: 'volume-calculator', name: 'Volume Calculator', category: 'utilities', preset: { measure: 'volume' },
    description: 'Volume of a cube, cuboid, cylinder, cone, sphere, hemisphere, pyramid, prism, frustum or capsule, exactly in terms of π where it can, with the surface area, formulas and working.',
    keywords: ['volume of a cylinder', 'volume of a cone', 'volume of a sphere', 'cubic', 'capacity', '3d shapes'] }),
  defineTool(solid, { id: 'surface-area-calculator', name: 'Surface Area Calculator', category: 'utilities', preset: { measure: 'surface-area' },
    description: 'Total and curved surface area of a cube, cuboid, cylinder, cone, sphere, hemisphere, pyramid, prism, frustum or capsule, exactly in terms of π and surds where it can, with the volume.',
    keywords: ['surface area of a cylinder', 'surface area of a cone', 'surface area of a sphere', 'lateral area', 'net', '3d shapes'] }),

  // Algebra
  defineTool(polynomialRoots, { id: 'cubic-solver', name: 'Cubic and Polynomial Equation Solver', category: 'utilities',
    description: 'Every root of a polynomial equation up to degree 10, such as x^3 - 6x^2 + 11x - 6 = 0: fraction roots exactly by the rational root theorem, quadratic factors in surds, the rest numerically, with the factored form.',
    keywords: ['cubic equation', 'polynomial roots', 'quartic', 'factor polynomial', 'rational root theorem', 'cubic formula', 'zeros of a polynomial'] }),
  defineTool(matrixCalculator, { id: 'matrix-calculator', name: 'Matrix Calculator', category: 'utilities',
    description: 'Determinant, inverse, transpose, rank, reduced row echelon form, trace, eigenvalues, products, sums and powers of matrices up to 10 × 10, in exact fractions, with the row operations shown.',
    keywords: ['determinant', 'inverse matrix', 'rref', 'matrix multiplication', 'eigenvalues', 'gauss jordan', 'linear algebra'] }),
  defineTool(complexCalculator, { id: 'complex-number-calculator', name: 'Complex Number Calculator', category: 'utilities',
    description: 'Work out expressions with complex numbers such as (3 + 4i)(1 - 2i) or (1 + i)^8, exactly in fractions where it can, and give the result in rectangular, polar and exponential form with its modulus and argument.',
    keywords: ['imaginary numbers', 'complex arithmetic', 'polar form', 'modulus', 'argument', 'conjugate', 'a + bi'] }),
  defineTool(vectorCalculator, { id: 'vector-calculator', name: 'Vector Calculator', category: 'utilities',
    description: 'Magnitude, unit vector, sum, difference, dot and cross product, angle between and projection of 2D, 3D or longer vectors, in exact fractions and surds where it can, with the working.',
    keywords: ['dot product', 'cross product', 'magnitude', 'angle between vectors', 'unit vector', 'vector projection'] }),
  defineTool(sequenceCalculator, { id: 'sequence-calculator', name: 'Arithmetic and Geometric Sequence Calculator', category: 'utilities',
    description: 'From the first few terms, or the first term and the difference or ratio, find the nth-term formula, any term, the sum of the first n terms and the sum to infinity, exactly in fractions.',
    keywords: ['arithmetic sequence', 'geometric sequence', 'nth term', 'arithmetic series', 'geometric series', 'common difference', 'common ratio'] }),

  // Calculus and symbolic algebra
  defineTool(derivative, { id: 'derivative-calculator', name: 'Derivative Calculator', category: 'utilities',
    description: 'Differentiate an expression such as x^3*sin(x) exactly, to any order up to 10, as plain text and LaTeX, optionally at a point; each answer is checked against a numerical derivative.',
    keywords: ['differentiate', 'derivative', 'd/dx', 'differentiation calculator', 'second derivative', 'calculus', 'slope of a curve'] }),
  defineTool(integral, { id: 'integral-calculator', name: 'Integral Calculator', category: 'utilities',
    description: 'Antiderivative or definite integral of an expression, exactly, as plain text and LaTeX, checked numerically. Says plainly when no closed form is found instead of guessing.',
    keywords: ['integrate', 'antiderivative', 'definite integral', 'indefinite integral', 'area under a curve', 'calculus', 'integration calculator'] }),
  defineTool(limit, { id: 'limit-calculator', name: 'Limit Calculator', category: 'utilities',
    description: 'The limit of an expression as x approaches a number or infinity, two-sided or from one side, exactly as plain text and LaTeX. Reports a limit that does not exist or cannot be found.',
    keywords: ['limits', 'lim', 'one-sided limit', 'limit at infinity', "l'hopital", 'calculus', 'evaluate the limit'] }),
  defineTool(rewrite, { id: 'simplify-expression', name: 'Simplify, Expand or Factor an Expression', category: 'utilities',
    description: 'Simplify an algebraic expression, expand its brackets or factor a polynomial, exactly, as plain text and LaTeX; the result is checked against the original at sample points.',
    keywords: ['simplify', 'expand brackets', 'factorise', 'factor polynomial', 'algebra calculator', 'simplify fractions with x', 'cas'] }),

  // Practice sheets
  defineTool(multiplicationTable, { id: 'multiplication-table', name: 'Multiplication Table', category: 'utilities',
    description: 'Times tables to print: one table, a list or a range such as 1-12, written out as 7 × 1 = 7 lines or drawn as one square multiplication chart.',
    keywords: ['times tables', 'multiplication chart', 'printable times table', '12 times table', 'multiplication grid', 'tables 1 to 12'] }),
  defineTool(mathWorksheet, { id: 'math-worksheet', name: 'Maths Worksheet Generator', category: 'utilities',
    description: 'Printable arithmetic worksheets with an answer key: addition, subtraction, multiplication, whole-number division or a mix, with the number range you choose; the same seed gives the same sheet.',
    keywords: ['math worksheets', 'arithmetic practice', 'addition worksheet', 'subtraction worksheet', 'multiplication worksheet', 'division worksheet', 'printable'] }),

  // Probability
  defineTool(zScore, { id: 'z-score-calculator', name: 'Z-Score Calculator', category: 'utilities',
    description: 'Standardise a value, z = (x - μ) / σ, or turn a z-score back into a value, with its percentile and the probabilities below, above and within it from the normal distribution.',
    keywords: ['standard score', 'z table', 'standardise', 'percentile', 'standard deviations from the mean', 'z value'] }),
  defineTool(normalDistribution, { id: 'normal-distribution', name: 'Normal Distribution Calculator', category: 'utilities',
    description: 'Probability that a normal variable is below, above or between values, P(X < x), or the inverse (the x for a probability), with z-scores and a shaded bell curve; accurate far into the tails.',
    keywords: ['normal probability', 'bell curve', 'gaussian', 'normal cdf', 'inverse normal', 'z table', 'area under the curve'] }),
  defineTool(probabilityCalculator, { id: 'probability-calculator', name: 'Probability Calculator', category: 'utilities',
    description: 'Combine two events that are independent, mutually exclusive or overlap by a given amount: P(A and B), P(A or B), neither, exactly one and conditional probabilities, in exact fractions, plus repeated tries.',
    keywords: ['probability of two events', 'independent events', 'mutually exclusive', 'conditional probability', 'at least once', 'union', 'intersection'] }),
];
