import { defineTool, type Tool } from '../registry.ts';
import { blurBackground, changeBackground } from '../engines/vision-ai/background.ts';
import { altTextGenerator } from '../engines/vision-ai/caption.ts';
import { colorizeOldPhoto } from '../engines/vision-ai/colorize.ts';
import { denoiseImage } from '../engines/vision-ai/denoise.ts';
import { depthMap } from '../engines/vision-ai/depth.ts';
import { removeObject } from '../engines/vision-ai/inpaint.ts';

// Image tools run by neural networks with ONNX Runtime, on the device: each model (permissively
// licensed, see engines/vision-ai/models.ts) is downloaded once when its tool first runs.
export const visionAiTools: Tool[] = [
  defineTool(removeObject, { id: 'inpaint-image', name: 'Inpaint Marked Areas of a Photo', category: 'images',
    description: 'Fill the areas a mask picture or rectangles mark with what the LaMa model judges is behind them, on your device. To paint the marks by hand, use the Object Remover.',
    keywords: ['remove object from photo', 'magic eraser', 'inpainting', 'remove person from picture', 'erase unwanted objects', 'object remover', 'cleanup picture', 'lama'] }),
  defineTool(changeBackground, { id: 'change-background', name: 'Change Photo Background', category: 'images',
    description: 'Put a new colour or picture behind the people in a photo, or cut them out on transparency. The MODNet model finds the people on your device.',
    keywords: ['change background', 'replace background', 'background changer', 'remove background from portrait', 'cut out person', 'white background photo', 'passport photo background', 'transparent background'] }),
  defineTool(blurBackground, { id: 'blur-background', name: 'Blur Photo Background', category: 'images',
    description: 'Blur what is behind the people in a photo for a portrait look, keeping them sharp. The MODNet model finds the people on your device; the blur avoids halos.',
    keywords: ['blur background', 'portrait mode', 'bokeh effect', 'background blur', 'depth of field', 'blur behind person', 'portrait blur'] }),
  defineTool(denoiseImage, { id: 'denoise-image', name: 'Photo Noise Remover', category: 'images',
    description: 'Clean grain, sensor noise and JPEG blockiness out of a photo with the SCUNet model, trained on real-world noise. Runs on your device in tiles.',
    keywords: ['denoise', 'remove noise from photo', 'reduce grain', 'noise reduction', 'clean up photo', 'remove jpeg artifacts', 'night photo noise', 'scunet'] }),
  defineTool(colorizeOldPhoto, { id: 'colorize-old-photo', name: 'Colourise Old Photos', category: 'images',
    description: 'Add colour to a black-and-white photo with the DDColor model, on your device. The photo keeps its detail; the colours are the model\'s plausible guess.',
    keywords: ['colorize photo', 'colourise', 'black and white to color', 'colorize old photo', 'add color to photo', 'restore old photo', 'ddcolor'] }),
  defineTool(depthMap, { id: 'depth-map', name: 'Depth Map from a Photo', category: 'images',
    description: 'Estimate how near each part of a photo is with Depth Anything V2 Small, on your device: a grey or heat-coloured depth map at the photo\'s own size.',
    keywords: ['depth map', 'depth estimation', 'monocular depth', 'depth from image', '3d photo', 'z-depth', 'depth anything'] }),
  defineTool(altTextGenerator, { id: 'alt-text-generator', name: 'Alt Text Generator', category: 'images',
    description: 'Describe a picture in a sentence or a paragraph, for alt text or captions, with Microsoft\'s Florence-2 model on your device; without a GPU a description takes one to two minutes, a detailed one longer. Check the words before using them.',
    keywords: ['alt text', 'image description', 'image caption generator', 'describe image', 'accessibility', 'caption a photo', 'image to text description', 'florence-2'] }),
];
