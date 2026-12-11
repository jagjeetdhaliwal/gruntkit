// Names and descriptions of the device checks and the calm and camera apps, kept apart from their code (see lazy.ts).
import type { AppMeta } from './types.ts';

export const reactionTimeMeta: AppMeta = {
  id: 'reaction-time-test',
  name: 'Reaction Time Test',
  description: 'Click or press a key the moment the panel turns green: five tries give your average and best reaction time in milliseconds.',
  category: 'utilities',
  keywords: ['reaction time', 'reflex test', 'reaction speed', 'human benchmark', 'reaction test', 'ms reaction'],
};

export const deadPixelMeta: AppMeta = {
  id: 'dead-pixel-test',
  name: 'Dead Pixel Test',
  description: 'Fill the screen with solid black, white, red, green and blue to spot dead or stuck pixels and backlight bleed on a new monitor or phone.',
  category: 'design',
  keywords: ['dead pixel test', 'stuck pixel', 'screen test', 'monitor test', 'backlight bleed', 'pixel checker'],
};

export const refreshRateMeta: AppMeta = {
  id: 'refresh-rate-test',
  name: 'Refresh Rate Test',
  description: 'Measure how many frames a second your screen shows this browser, to check that a 120 or 144 Hz monitor really runs at that rate.',
  category: 'design',
  keywords: ['refresh rate test', 'hz test', '144hz test', 'fps test', 'monitor hz', 'frame rate check'],
};

export const mouseTestMeta: AppMeta = {
  id: 'mouse-test',
  name: 'Mouse Button Test',
  description: 'Check every mouse button and the scroll wheel, and catch a worn switch that double-clicks on its own, from the time between clicks.',
  category: 'utilities',
  keywords: ['mouse test', 'double click test', 'mouse button test', 'mouse double clicking', 'scroll wheel test', 'click test'],
};

export const gamepadTesterMeta: AppMeta = {
  id: 'gamepad-tester',
  name: 'Gamepad Tester',
  description: 'Check a game controller: every button and trigger, both sticks with their exact values, and stick drift when they are at rest.',
  category: 'utilities',
  keywords: ['gamepad tester', 'controller test', 'stick drift test', 'xbox controller test', 'ps5 controller test', 'joystick test'],
};

export const breathingMeta: AppMeta = {
  id: 'breathing-exercise',
  name: 'Breathing Exercise',
  description: 'Follow a calm breathing pace: box breathing, 4-7-8 or slow even breaths, with a circle that grows and shrinks and a count for each step.',
  category: 'utilities',
  keywords: ['box breathing', 'breathing exercise', '4-7-8 breathing', 'calm down', 'breathe', 'relax'],
};

export const photoBoothMeta: AppMeta = {
  id: 'photo-booth',
  name: 'Photo Booth',
  description: 'Take a strip of photos with your webcam after a countdown, in colour, black and white or sepia, and save the strip as one picture.',
  category: 'media',
  keywords: ['photo booth', 'photo strip', 'webcam photo booth', 'selfie strip', 'photobooth online'],
};
