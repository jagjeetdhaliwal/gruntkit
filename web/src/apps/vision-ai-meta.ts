// Names and descriptions of the AI image apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const removeObjectMeta: AppMeta = {
  id: 'remove-object',
  name: 'Object Remover',
  description: 'Paint over people, things or blemishes in a photo and the LaMa model fills the gap with what should be behind them. Runs on your device; the photo is never uploaded.',
  category: 'images',
  keywords: ['remove object from photo', 'magic eraser', 'erase people from photo', 'remove unwanted objects', 'photo cleanup', 'inpainting', 'remove tourists from photo', 'remove blemish'],
  features: [
    'Paint over what should go with a brush from 4 to 120 pixels, or type rectangles',
    'The LaMa model fills the marked area',
    'Marks shown as black and white stripes that stand out on any colour',
    'Remove several things one after another, with undo',
    'Takes pictures up to 24 million pixels',
  ],
  opens: ['image/*'],
  saves: ['PNG'],
};

export const webcamBackgroundMeta: AppMeta = {
  id: 'webcam-virtual-background',
  name: 'Webcam Virtual Background',
  description: 'Blur or replace what is behind you on your webcam, live, with the MODNet model running on your device. The camera starts only when you ask; no video leaves it.',
  category: 'images',
  keywords: ['virtual background', 'webcam background', 'blur webcam background', 'background replacement', 'green screen without green screen', 'video call background', 'webcam blur'],
  features: [
    'Blur, a solid colour or a picture behind you, live',
    'The MODNet model finds you in each frame',
    'Blur strength you can set',
    'Shows frames per second',
    'Camera starts only when you press the button',
    'Take a still photo of the result',
  ],
  opens: ['image/*'],
  saves: ['PNG'],
};
