// Names and descriptions of the screen ruler, protractor, reading ruler and responsive preview,
// kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const rulerMeta: AppMeta = {
  id: 'ruler',
  name: 'Screen Ruler',
  description: 'A ruler in centimetres or inches on your screen. Calibrate it once against a bank card so it measures real lengths; the setting stays in this browser.',
  category: 'design',
  keywords: ['online ruler', 'actual size ruler', 'cm ruler', 'inch ruler', 'measure on screen', 'mm ruler'],
};

export const protractorMeta: AppMeta = {
  id: 'protractor',
  name: 'Online Protractor',
  description: 'Measure or draw angles with an on-screen protractor: drag the arm, use the arrow keys or type an angle, in a half circle or a full 360°.',
  category: 'design',
  keywords: ['protractor', 'measure angle', 'angle finder', 'degrees', '360 protractor'],
};

export const readingRulerMeta: AppMeta = {
  id: 'reading-ruler',
  name: 'Reading Ruler',
  description: 'Paste text and read it with a tinted band that follows your pointer or the arrow keys and dims the lines around it, to help keep your place.',
  category: 'text',
  keywords: ['reading ruler', 'reading guide', 'line focus', 'dyslexia reading aid', 'reading strip'],
};

export const responsiveTesterMeta: AppMeta = {
  id: 'responsive-tester',
  name: 'Responsive Preview',
  description: 'See your HTML at phone, tablet and desktop widths side by side, each in a sandboxed frame, to catch layouts that break at small sizes.',
  category: 'design',
  keywords: ['responsive tester', 'mobile preview', 'screen sizes preview', 'responsive design checker', 'viewport tester'],
};
