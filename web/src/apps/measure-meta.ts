// Names and descriptions of the screen ruler, protractor, reading ruler and responsive preview,
// kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const rulerMeta: AppMeta = {
  id: 'ruler',
  name: 'Screen Ruler',
  description: 'A ruler in centimetres or inches on your screen. Calibrate it once against a bank card so it measures real lengths; the setting stays in this browser.',
  category: 'design',
  keywords: ['online ruler', 'actual size ruler', 'cm ruler', 'inch ruler', 'measure on screen', 'mm ruler'],
  features: [
    'Centimetres (mm ticks) or inches (1/16 in ticks)',
    'Calibrate against a bank card 85.6 mm wide',
    'Card width set from 150 to 900 CSS pixels',
    'Says whether the ruler is calibrated and how many pixels make 1 cm',
    'Forget the calibration to go back to the default',
  ],
};

export const protractorMeta: AppMeta = {
  id: 'protractor',
  name: 'Online Protractor',
  description: 'Measure or draw angles with an on-screen protractor: drag the arm, use the arrow keys or type an angle, in a half circle or a full 360°.',
  category: 'design',
  keywords: ['protractor', 'measure angle', 'angle finder', 'degrees', '360 protractor'],
  features: [
    'Half circle (0 to 180°) or full circle (0 to 360°)',
    'Drag anywhere on the protractor to set the angle',
    'Type an angle; past 180° switches to the full circle',
    'Readings to a tenth of a degree',
    'Ticks every degree, labels every 10°',
  ],
  keys: [
    { on: ['ArrowUp', 'ArrowLeft'], does: 'raise the angle by 1° (10° with Shift)' },
    { on: ['ArrowDown', 'ArrowRight'], does: 'lower the angle by 1° (10° with Shift)' },
    { on: ['Home'], does: 'go to 0°' },
    { on: ['End'], does: 'go to the largest angle' },
  ],
};

export const readingRulerMeta: AppMeta = {
  id: 'reading-ruler',
  name: 'Reading Ruler',
  description: 'Paste text and read it with a tinted band that follows your pointer or the arrow keys and dims the lines around it, to help keep your place.',
  category: 'text',
  keywords: ['reading ruler', 'reading guide', 'line focus', 'dyslexia reading aid', 'reading strip'],
  features: [
    'Paste any text to read',
    'Band follows the pointer, or a tap on a touch screen',
    'Band height of 1 to 6 lines',
    'Yellow, blue, green, pink or no tint',
    'Dims the lines above and below the band (can be turned off)',
    'Normal, large or extra large text',
  ],
  keys: [
    { on: ['ArrowDown', 'ArrowUp'], does: 'move the band a line down or up' },
    { on: ['PageDown', 'PageUp'], does: 'move the band a page' },
    { on: ['Home', 'End'], does: 'go to the start or end' },
  ],
};

export const responsiveTesterMeta: AppMeta = {
  id: 'responsive-tester',
  name: 'Responsive Preview',
  description: 'See your HTML at phone, tablet and desktop widths side by side, each in a sandboxed frame, to catch layouts that break at small sizes.',
  category: 'design',
  keywords: ['responsive tester', 'mobile preview', 'screen sizes preview', 'responsive design checker', 'viewport tester'],
  features: [
    'Preview HTML at 320, 375, 414, 768, 1024 and 1280 px side by side',
    'Add another width from 200 to 3840 px',
    'Frame height from 200 to 2000 px',
    'Wide frames scaled down to fit, with the scale shown',
    'Each frame sandboxed: scripts run but cannot reach the page',
    'Warns when the HTML has no viewport meta tag',
  ],
};
