// Names and descriptions of the device checks and the calm and camera apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const reactionTimeMeta: AppMeta = {
  id: 'reaction-time-test',
  name: 'Reaction Time Test',
  description: 'Click or press Space the moment the panel turns green: five tries give your average and best reaction time in milliseconds.',
  category: 'utilities',
  keywords: ['reaction time', 'reflex test', 'reaction speed', 'human benchmark', 'reaction test', 'ms reaction'],
  features: [
    'Five tries, with average and best in milliseconds',
    'Random wait of 1.5 to 4 seconds before green',
    'Clicking too early does not count',
    'Timed from the press itself, not the click',
    "Each try's time listed",
  ],
  keys: [{ on: [' ', 'Enter'], does: 'react, or start the next try' }],
};

export const deadPixelMeta: AppMeta = {
  id: 'dead-pixel-test',
  name: 'Dead Pixel Test',
  description: 'Fill the screen with solid black, white, red, green and blue to spot dead or stuck pixels and backlight bleed on a new monitor or phone.',
  category: 'design',
  keywords: ['dead pixel test', 'stuck pixel', 'screen test', 'monitor test', 'backlight bleed', 'pixel checker'],
  features: [
    'Nine colours: black, white, red, green, blue, grey, cyan, magenta and yellow',
    'Full screen',
    'Click to step to the next colour',
    'Pick any colour directly',
  ],
  keys: [{ on: ['ArrowRight', ' '], does: 'next colour' }, { on: ['ArrowLeft'], does: 'previous colour' }],
};

export const refreshRateMeta: AppMeta = {
  id: 'refresh-rate-test',
  name: 'Refresh Rate Test',
  description: 'Measure how many frames a second your screen shows this browser, to check that a 120 or 144 Hz monitor really runs at that rate.',
  category: 'design',
  keywords: ['refresh rate test', 'hz test', '144hz test', 'fps test', 'monitor hz', 'frame rate check'],
  features: [
    "Measures frames a second from the browser's frame timing",
    'Snaps to common rates from 24 to 500 Hz',
    'Frame time in ms with its jitter',
    'Starts over when the tab is hidden',
    'Measure again',
  ],
};

export const mouseTestMeta: AppMeta = {
  id: 'mouse-test',
  name: 'Mouse Button Test',
  description: 'Check every mouse button and the scroll wheel, and catch a worn switch that double-clicks on its own, from the time between clicks.',
  category: 'design',
  keywords: ['mouse test', 'double click test', 'mouse button test', 'mouse double clicking', 'scroll wheel test', 'click test'],
  features: [
    'Left, middle, right, back and forward buttons counted',
    'Wheel up and down counted',
    'Flags a press that comes too soon after a release (a bouncing switch)',
    'Double-click limit of 50, 80 or 120 ms',
    'Keeps back and forward from leaving the page',
    'Reset counts',
  ],
};

export const gamepadTesterMeta: AppMeta = {
  id: 'gamepad-tester',
  name: 'Gamepad Tester',
  description: 'Check a game controller: every button and trigger, both sticks with their exact values, and stick drift when they are at rest.',
  category: 'design',
  keywords: ['gamepad tester', 'controller test', 'stick drift test', 'xbox controller test', 'ps5 controller test', 'joystick test'],
  features: [
    'Every connected controller, with its name and mapping',
    'Each button, with Xbox and PlayStation names on standard controllers',
    'Trigger pressure as a percentage',
    'Stick positions to three decimals, marked when they may drift',
    'Test rumble',
  ],
};

export const breathingMeta: AppMeta = {
  id: 'breathing-exercise',
  name: 'Breathing Exercise',
  description: 'Follow a calm breathing pace: box breathing, 4-7-8 or slow even breaths, with a circle that grows and shrinks and a count for each step.',
  category: 'utilities',
  keywords: ['box breathing', 'breathing exercise', '4-7-8 breathing', 'calm down', 'breathe', 'relax'],
  features: [
    'Box (4-4-4-4), 4-7-8, slow even (5-5) and longer out-breath (4-6) paces',
    'Sessions of 1, 3, 5 or 10 minutes',
    'Circle grows and shrinks with each breath',
    'Seconds counted down for each step',
    'Finishes the round in progress and says how many rounds you did',
  ],
};

export const photoBoothMeta: AppMeta = {
  id: 'photo-booth',
  name: 'Photo Booth',
  description: 'Take a strip of photos with your webcam after a countdown, in colour, black and white or sepia, and save the strip as one picture.',
  category: 'media',
  keywords: ['photo booth', 'photo strip', 'webcam photo booth', 'selfie strip', 'photobooth online'],
  features: [
    'Strips of 3, 4 or 6 photos',
    '3-second countdown before each photo',
    'Strip in one column or a two-column grid',
    'Colour, black and white, sepia, warm or cool look',
    'Optional caption under the photos',
    'Mirror the picture',
    'Stop a strip partway',
  ],
  saves: ['JPEG'],
};
