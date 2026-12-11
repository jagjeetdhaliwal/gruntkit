import { defineTool, type Tool } from '../registry.ts';
import {
  abTest, anova, binomialProbability, chiSquare, confidenceInterval, correlation, expectedValue, linearRegression, marginOfError, pValue, permutationCombination, sampleSize, tTest,
} from '../engines/stats/inference.ts';
import { testGrade } from '../engines/calc/test-grade.ts';
import { nameSplitter } from '../engines/data/names.ts';

// Statistics for surveys, experiments and homework, plus two data-handling helpers for school and CRM lists.
export const statsTools: Tool[] = [
  // Probability
  defineTool(permutationCombination, { id: 'permutation-combination', name: 'Permutation and Combination Calculator', category: 'utilities',
    description: 'nPr and nCr, with or without repetition, exactly to any number of digits, with the formula and the odds of one particular pick (1 in nCr).',
    keywords: ['npr', 'ncr', 'combinations', 'permutations', 'n choose k', 'lottery odds', 'binomial coefficient'] }),
  defineTool(binomialProbability, { id: 'binomial-probability', name: 'Binomial Probability Calculator', category: 'utilities',
    description: 'Chance of exactly k successes in n tries, and of at most, fewer than, at least or more than k, with the mean and standard deviation; tails keep their digits.',
    keywords: ['binomial distribution', 'k successes in n trials', 'coin toss probability', 'binompdf', 'binomcdf', 'at least'] }),
  defineTool(expectedValue, { id: 'expected-value', name: 'Expected Value Calculator', category: 'utilities',
    description: 'Expected value of a bet, game or decision from outcomes and their probabilities (0.25, 25% or 1/4), exactly in fractions, with the variance and whether it pays on average.',
    keywords: ['ev calculator', 'is the bet worth it', 'expected payoff', 'expected return', 'mean of a distribution', 'gambling odds'] }),

  // Statistics
  defineTool(sampleSize, { id: 'sample-size-calculator', name: 'Sample Size Calculator', category: 'data',
    description: 'How many responses a survey needs for a margin of error and confidence level, with the finite population correction for small populations.',
    keywords: ['survey sample size', 'how many respondents', 'statistically significant sample', 'cochran formula', 'population size'] }),
  defineTool(marginOfError, { id: 'margin-of-error', name: 'Margin of Error Calculator', category: 'data',
    description: 'Margin of error of a survey or poll from its sample size, confidence level and result, with the range the true value likely lies in.',
    keywords: ['poll margin of error', 'survey accuracy', 'plus or minus', 'sampling error', 'confidence level'] }),
  defineTool(confidenceInterval, { id: 'confidence-interval', name: 'Confidence Interval Calculator', category: 'data',
    description: 'Confidence interval for a mean (t or z, from raw data or the mean, standard deviation and count) or for a proportion (Wilson and Wald).',
    keywords: ['95% confidence interval', 'ci for the mean', 'proportion interval', 'wilson interval', 't interval', 'estimate range'] }),
  defineTool(tTest, { id: 't-test-calculator', name: 'T-Test Calculator', category: 'data',
    description: 'Compare two means with Welch\'s, the pooled (Student\'s) or a paired t-test, or one mean against a value: t, degrees of freedom, p-value, interval and Cohen\'s d.',
    keywords: ['students t test', 'welch t test', 'paired t test', 'two sample t test', 'compare means', 'one sample t test'] }),
  defineTool(chiSquare, { id: 'chi-square-calculator', name: 'Chi-Square Test Calculator', category: 'data',
    description: 'Chi-square test of independence for a table of counts, or goodness of fit for one row: the statistic, degrees of freedom, p-value, expected counts and Cramér\'s V.',
    keywords: ['chi squared test', 'contingency table', 'test of independence', 'goodness of fit', 'crosstab', 'categorical data'] }),
  defineTool(correlation, { id: 'correlation-calculator', name: 'Correlation Coefficient Calculator', category: 'data',
    description: 'Pearson\'s r, r² and Spearman\'s rank correlation for two columns of numbers, with the p-value and how strong the link is.',
    keywords: ['pearson correlation', 'spearman', 'r value', 'correlation coefficient', 'r squared', 'relationship between two variables'] }),
  defineTool(linearRegression, { id: 'linear-regression', name: 'Linear Regression Calculator', category: 'data',
    description: 'Line of best fit by least squares, y = mx + b, with r², standard errors, the slope\'s p-value and a prediction for any x.',
    keywords: ['line of best fit', 'least squares', 'regression line', 'trend line', 'slope and intercept', 'predict'] }),
  defineTool(pValue, { id: 'p-value-calculator', name: 'P-Value Calculator', category: 'data',
    description: 'P-value of a z, t, chi-square or F statistic, two-tailed, left or right, with whether it is significant at 5% and 1%.',
    keywords: ['p value from z', 'p value from t', 'statistical significance', 'f distribution', 'chi square p value', 'hypothesis test'] }),
  defineTool(anova, { id: 'anova-calculator', name: 'One-Way ANOVA Calculator', category: 'data',
    description: 'One-way analysis of variance for three or more groups: the F ratio, p-value, the between and within sums of squares, and eta squared.',
    keywords: ['anova', 'analysis of variance', 'f test', 'compare several means', 'anova table', 'eta squared'] }),
  defineTool(abTest, { id: 'ab-test-significance', name: 'A/B Test Significance Calculator', category: 'data',
    description: 'Did B really beat A? Conversion rates, uplift, the interval for the difference and the p-value of a two-proportion z-test.',
    keywords: ['ab test calculator', 'split test significance', 'conversion rate test', 'statistical significance', 'did b win', 'experiment results'] }),

  // School and lists
  defineTool(testGrade, { id: 'test-grade-calculator', name: 'Test Grade Calculator', category: 'utilities',
    description: 'A test score as a percentage and a letter grade (17/20 = 85% = B), exactly, with an optional chart of every score on the test for marking.',
    keywords: ['test score calculator', 'grade percentage', 'ez grader', 'quiz grade', 'points to percent', 'letter grade'] }),
  defineTool(nameSplitter, { id: 'name-splitter', name: 'Name Splitter', category: 'data',
    description: 'Split full names into title, first, middle, last and suffix columns for a CRM import, handling "Last, First", Dr and Jr, nicknames and van der or de la.',
    keywords: ['split full name', 'first and last name', 'separate names', 'name parser', 'crm import', 'mailing list'] }),
];
