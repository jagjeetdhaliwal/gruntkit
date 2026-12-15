import { defineTool, type Param, type Tool } from '../registry.ts';
import { chromaKey, inkExtract, removeBackground, removeEverywhere } from '../engines/compose/background.ts';
import { colorBlindness, colorExtract, compare, paletteImage } from '../engines/compose/color.ts';
import { collage, squareImage } from '../engines/compose/collage.ts';
import { filters } from '../engines/compose/edit.ts';
import { screenshotFrame } from '../engines/compose/frame.ts';
import { gifMaker } from '../engines/compose/gif.ts';
import { iconSet, textFavicon } from '../engines/compose/icon.ts';
import { combine, contactSheet, split, spriteSheet } from '../engines/compose/layout.ts';
import { pixelColor } from '../engines/compose/pick.ts';
import { qrScan } from '../engines/compose/qr-scan.ts';
import { redact } from '../engines/compose/redact.ts';
import { SOCIAL_SIZES, socialImage } from '../engines/compose/social.ts';
import { ascii, caption, codeImage, meme, textOverlay, watermark } from '../engines/compose/text.ts';

/**
 * A tool with some of its params changed: other defaults for this job, or kept off the web form where the preset makes
 * them do nothing (still accepted, so calls shared with sibling tools work). The engine itself stays shared.
 */
function adjust(tool: Tool, changes: Record<string, Partial<Param>>): Tool {
  for (const key of Object.keys(changes)) if (!(key in tool.params)) throw new Error(`${tool.id}: no param "${key}" to adjust`);
  return { ...tool, params: Object.fromEntries(Object.entries(tool.params).map(([key, param]) => [key, key in changes ? { ...param, ...changes[key] } : param])) };
}

const GENERIC_FRAME = 'The frame is a simple generic drawing, not a copy of any real product.';
/** Stitching: match sizes to the first image and fill any gap with white (the general Combine keeps none and transparent). */
const STITCH: Record<string, Partial<Param>> = { match: { default: 'first' }, background: { default: '#ffffff' } };
/** The phone and laptop drawings have no title bar and their own corners: those fields stay off their forms. */
const UNUSED_FRAME: Record<string, Partial<Param>> = { title: { agentOnly: true }, radius: { agentOnly: true } };

const social = (id: string, name: string, platform: keyof typeof SOCIAL_SIZES, use: string, keywords: string[]): Tool => {
  const [width, height] = SOCIAL_SIZES[platform];
  return defineTool(socialImage, { id, name, category: 'social', preset: { platform }, keywords,
    description: `Fit an image to ${width}x${height} pixels, ${use}, by cropping (cover), padding (contain) or stretching; width and height can be overridden if the platform's size has changed. Returns the image file.` });
};

export const composeTools: Tool[] = [
  // Photo-editor presets. Crop and rotate are the images group's `image-crop` and `image-rotate`.
  defineTool(filters, { id: 'image-filters', name: 'Image Filters', category: 'images',
    description: 'Apply a look (grayscale, sepia, invert, warm, cool, vintage, noir) and adjust brightness, contrast, saturation and blur with stated per-pixel formulas; returns the filtered file.',
    keywords: ['filter', 'grayscale', 'sepia', 'invert', 'brightness', 'contrast', 'saturation', 'blur'] }),

  // Hiding parts of an image.
  defineTool(redact, { id: 'image-redact', name: 'Blur or Redact Regions', category: 'images',
    description: 'Hide rectangular regions of an image (x,y,width,height in pixels or percent) by blurring, pixelating or covering them with a solid colour; only solid removes the content beyond recovery. Returns the edited file.',
    keywords: ['redact', 'blur', 'censor', 'hide', 'privacy', 'black box', 'anonymize'] }),
  adjust(defineTool(redact, { id: 'image-pixelate', name: 'Pixelate Image', category: 'images', preset: { method: 'pixelate' },
    paramDescriptions: { regions: 'Areas to pixelate, one per line or separated by semicolons, each as x,y,width,height in pixels (10,20,200,50) or percent (10%,20%,50%,25%); leave empty to pixelate the whole image.', color: 'Not used here: pixelating fills nothing. (The colour belongs to the solid boxes of Redact Image; it is accepted so calls shared with that tool work.)', strength: 'Pixelate block size in pixels (1-2000). 0 picks one: a fifth of a region\'s shorter side (at least 6), or 1/64 of the longer side when the whole image is processed.' },
    description: 'Pixelate a whole image or chosen regions: each block of the given size is replaced by its average colour. Returns the pixelated file.',
    keywords: ['pixelate', 'mosaic', 'blocks', 'censor', 'pixel art'] }), { color: { agentOnly: true } }),

  // Arranging images.
  defineTool(split, { id: 'image-split', name: 'Split Image into Tiles', category: 'images',
    description: 'Cut an image into a grid of rows x columns and return one file per tile, named by row and column; tile edges are rounded so every pixel lands in exactly one tile. Optionally crop or pad the image first so every tile has one shape, such as 3:4 for an Instagram profile grid, and number the tiles in the order to post them.',
    keywords: ['split', 'tiles', 'grid', 'slice', 'carousel', 'cut'] }),
  defineTool(combine, { id: 'image-combine', name: 'Combine Images', category: 'images',
    description: 'Join several images into one, stacked vertically, side by side or in a grid, with optional gap, background and size matching; returns the combined file and where each image was placed.',
    keywords: ['merge', 'join', 'stitch', 'collage', 'concatenate', 'side by side'] }),
  // Screenshots and before/after pairs want equal widths (heights) and no transparent bands, which chat apps show as black.
  adjust(defineTool(combine, { id: 'screenshot-stitch-vertical', name: 'Stitch Images Vertically', category: 'images', preset: { direction: 'vertical', columns: 2 },
    description: 'Stack images top to bottom into one tall image, in the order given, for example consecutive screenshots of a long page; images are placed edge to edge without detecting overlap. Returns the stitched file.',
    keywords: ['stitch', 'screenshots', 'long screenshot', 'vertical', 'stack', 'append'] }), STITCH),
  adjust(defineTool(combine, { id: 'screenshot-stitch-horizontal', name: 'Stitch Images Side by Side', category: 'images', preset: { direction: 'horizontal', columns: 2 },
    description: 'Place images left to right in one wide image, in the order given, for example a before and after pair. Returns the stitched file.',
    keywords: ['stitch', 'side by side', 'horizontal', 'before after', 'append'] }), STITCH),
  defineTool(collage, { id: 'image-collage-maker', name: 'Photo Collage Maker', category: 'images',
    description: 'Lay out 2 to 9 photos on a collage template (balanced rows, grid, one row or column, or one big photo with the rest beside or below) at a chosen aspect such as 1:1, 4:5 or 9:16, with gaps, a border and a background colour; returns the image and each photo\'s cell.',
    keywords: ['collage', 'photo collage', 'photo grid', 'layout', 'template', 'instagram', 'story', 'picture collage'] }),
  defineTool(contactSheet, { id: 'contact-sheet', name: 'Contact Sheet', category: 'images',
    description: 'Lay out many images as a grid of thumbnails on one sheet, optionally with file-name labels and a title; returns the sheet image and the cell positions.',
    keywords: ['thumbnails', 'overview', 'index sheet', 'proof sheet', 'grid', 'montage'] }),
  defineTool(spriteSheet, { id: 'sprite-sheet-generator', name: 'Sprite Sheet Generator', category: 'images',
    description: 'Pack images into one PNG sprite sheet of equal cells (grid, single row or single column) and return it with each sprite\'s x, y, width and height and matching CSS background-position rules.',
    keywords: ['sprite', 'atlas', 'css sprites', 'game', 'texture', 'frames'] }),

  // Colour.
  defineTool(colorExtract, { id: 'color-extractor', name: 'Extract Colours from Image', category: 'images',
    description: 'Lists the main colours in an image as hex codes, most common first, with how much of the picture each covers. Each colour is one that appears in the picture; shares are counted pixel by pixel (images over one megapixel are sampled on a regular grid).',
    keywords: ['dominant color', 'palette', 'hex', 'median cut', 'eyedropper', 'colors'] }),
  defineTool(paletteImage, { id: 'image-palette', name: 'Palette from Image', category: 'images',
    description: 'Build a colour palette from an image: its main colours as hex codes, most common first with each one\'s share of the picture, plus a PNG strip of swatches. Each swatch is a colour that appears in the picture.',
    keywords: ['palette', 'swatches', 'color scheme', 'dominant color', 'median cut'] }),
  defineTool(pixelColor, { id: 'image-color-picker', name: 'Image Colour Picker', category: 'images',
    description: 'Read the colour of one pixel of an image (or the mean of a small square around it) as hex, RGB and HSL with its alpha, and list the image\'s main colours with their shares. On the website, click the picture to pick.',
    keywords: ['color picker', 'colour picker', 'eyedropper', 'pick color from image', 'pixel color', 'hex from image', 'rgb', 'hsl'] }),
  defineTool(compare, { id: 'image-compare', name: 'Compare Images', category: 'images',
    description: 'Compare two same-sized images pixel by pixel: reports how many pixels differ beyond a tolerance, the largest channel difference, mean absolute error, RMSE and the bounding box of changes, and returns a diff image with differences highlighted.',
    keywords: ['diff', 'difference', 'visual regression', 'pixel match', 'identical', 'before after'] }),
  defineTool(colorBlindness, { id: 'color-blindness-simulator', name: 'Colour-Blindness Simulator', category: 'design',
    description: 'See how an image looks to someone red-blind, green-blind, blue-blind or with no colour vision (protanopia, deuteranopia, tritanopia, achromatopsia); returns the simulated file. Uses the Machado, Oliveira and Fernandes (2009) model at full severity.',
    keywords: ['color blind', 'accessibility', 'a11y', 'cvd', 'protanopia', 'deuteranopia', 'tritanopia'] }),
  defineTool(colorBlindness, { id: 'image-color-blindness', name: 'Colour-Blindness Check', category: 'images', preset: { type: 'all' },
    description: 'See how an image looks to people with the four main kinds of colour blindness (red-blind, green-blind, blue-blind and no colour vision), one file each, to check that nothing relies on colour alone. Simulated with the Machado et al. (2009) model at full severity.',
    keywords: ['color blind', 'accessibility', 'a11y', 'cvd', 'check', 'all types'] }),

  // Text and marks on images.
  defineTool(watermark, { id: 'image-watermark', name: 'Watermark Image', category: 'images',
    description: 'Overlay a text or image watermark at a corner, edge or centre, or tiled across the image, with size, opacity and rotation; returns the watermarked file.',
    keywords: ['watermark', 'logo', 'copyright', 'stamp', 'overlay', 'brand'] }),
  defineTool(meme, { id: 'meme-generator', name: 'Meme Generator', category: 'images',
    description: 'Draw classic meme captions on an image: bold outlined capitals centred at the top and bottom, wrapped and sized to fit; returns the captioned file.',
    keywords: ['meme', 'meme maker', 'make a meme', 'top text', 'bottom text', 'caption', 'funny', 'impact font'] }),
  defineTool(caption, { id: 'add-caption', name: 'Add Caption', category: 'images',
    description: 'Add a caption in a band below or above an image, extending the canvas so the picture is not covered; returns the captioned file and the band position.',
    keywords: ['caption', 'label', 'subtitle', 'text below image', 'annotation'] }),
  defineTool(textOverlay, { id: 'add-text-to-image', name: 'Add Text to Image', category: 'images',
    description: 'Draw text on an image at a named position or exact x,y, with font size, colour, optional outline and background box; returns the file and the text block position.',
    keywords: ['text overlay', 'label', 'annotate', 'title', 'write on image'] }),
  defineTool(codeImage, { id: 'code-to-image', name: 'Code to Image', category: 'developer',
    description: 'Render code or plain text as a PNG: monospace text on a dark or light rounded panel over a coloured backdrop, with optional title and line numbers. Text is drawn in one colour; there is no syntax highlighting.',
    keywords: ['code screenshot', 'snippet', 'share code', 'monospace', 'carbon'] }),
  defineTool(ascii, { id: 'image-to-ascii', name: 'Image to ASCII Art', category: 'images',
    description: 'Convert an image to ASCII art text: each character cell is the mean brightness of its pixels mapped onto a ramp of characters; returns the text lines.',
    keywords: ['ascii art', 'text art', 'terminal', 'characters'] }),

  // Making an image square without cropping it.
  defineTool(squareImage, { id: 'square-image-no-crop', name: 'Square Image Without Cropping', category: 'images',
    description: 'Fit a whole image into a square without cutting anything off: the free space is filled with a blurred copy of the picture, a solid colour or transparency, at the image\'s own size or a chosen side length.',
    keywords: ['no crop', 'square', 'fit to square', 'pad', 'blur background', 'instagram no crop', 'whatsapp dp', 'profile picture'] }),

  // Screenshot presentation.
  defineTool(screenshotFrame, { id: 'screenshot-studio', name: 'Screenshot Backdrop and Frame', category: 'images',
    description: `Present a screenshot on a colour or gradient backdrop with padding, rounded corners and a drop shadow, optionally inside a browser, window, phone or laptop frame; returns the image and where the screenshot sits in it. ${GENERIC_FRAME}`,
    keywords: ['screenshot', 'beautify', 'mockup', 'backdrop', 'gradient', 'shadow', 'frame'] }),
  defineTool(screenshotFrame, { id: 'browser-mockup', name: 'Browser Window Mockup', category: 'images', preset: { frame: 'browser' },
    description: `Put a screenshot inside a browser-style window (a top bar with three dots and an address field showing your text) on a backdrop; returns the image. ${GENERIC_FRAME}`,
    keywords: ['browser frame', 'mockup', 'screenshot', 'address bar', 'website'] }),
  defineTool(screenshotFrame, { id: 'macos-window-frame', name: 'Window Frame (macOS Style)', category: 'images', preset: { frame: 'macos' },
    description: `Put a screenshot inside a window with a title bar and three round buttons at the left, the layout used on macOS, on a backdrop; returns the image. ${GENERIC_FRAME}`,
    keywords: ['window frame', 'mac', 'title bar', 'traffic lights', 'screenshot', 'mockup'] }),
  defineTool(screenshotFrame, { id: 'windows-window-frame', name: 'Window Frame (Windows Style)', category: 'images', preset: { frame: 'windows' },
    description: `Put a screenshot inside a window with a left-aligned title and minimise, maximise and close glyphs at the right, the layout used on Windows, on a backdrop; returns the image. ${GENERIC_FRAME}`,
    keywords: ['window frame', 'title bar', 'screenshot', 'mockup', 'desktop app'] }),
  // Title and corner radius are for the window and browser frames; the phone and laptop drawings have their own.
  adjust(defineTool(screenshotFrame, { id: 'phone-mockup', name: 'Phone Mockup', category: 'images', preset: { frame: 'phone' },
    paramDescriptions: { title: 'Not used: the phone drawing has no title bar (accepted so calls shared with the other frames work).', radius: 'Not used: the phone drawing has its own corner radius (accepted so calls shared with the other frames work).' },
    description: `Put a screenshot inside a plain phone body with rounded corners and an even bezel, on a backdrop; returns the image. ${GENERIC_FRAME}`,
    keywords: ['phone frame', 'mobile', 'device mockup', 'app screenshot', 'smartphone'] }), UNUSED_FRAME),
  adjust(defineTool(screenshotFrame, { id: 'laptop-mockup', name: 'Laptop Mockup', category: 'images', preset: { frame: 'laptop' },
    paramDescriptions: { title: 'Not used: the laptop drawing has no title bar (accepted so calls shared with the other frames work).', radius: 'Not used: the laptop drawing has its own corner radius (accepted so calls shared with the other frames work).' },
    description: `Put a screenshot on the screen of a plain laptop drawing (lid with bezel on a thin base), on a backdrop; returns the image. ${GENERIC_FRAME}`,
    keywords: ['laptop frame', 'device mockup', 'notebook', 'screenshot'] }), UNUSED_FRAME),

  // Icons and animation.
  defineTool(iconSet, { id: 'favicon-generator', name: 'Favicon Generator', category: 'images', preset: { mode: 'favicon' },
    paramDescriptions: { sizes: 'Sizes inside favicon.ico, 1-256, comma-separated (default 16,32,48). The PNG favicons, touch icon and app icons are always made.', background: 'Fill behind the artwork as hex, rgb() or hsl(), or "transparent"; a colour is also the web manifest\'s theme colour.' },
    description: 'Make a website icon set from one image: favicon.ico (PNG-in-ICO, 16/32/48 by default), PNG favicons at 16, 32 and 48, a 180 px touch icon on white, 192 and 512 px icons and a web manifest, plus the HTML link tags.',
    keywords: ['favicon', 'ico', 'apple-touch-icon', 'web manifest', 'site icon', 'pwa'] }),
  defineTool(textFavicon, { id: 'text-favicon', name: 'Letter or Emoji Favicon', category: 'images',
    description: 'Make a favicon set from one to three characters (a letter, initials or an emoji) on a coloured square, rounded square or circle: favicon.ico, PNGs at 16, 32, 48, 180, 192 and 512 px, a web manifest and the HTML link tags.',
    keywords: ['favicon', 'letter icon', 'emoji favicon', 'initials', 'monogram'] }),
  defineTool(iconSet, { id: 'image-to-ico', name: 'Image to ICO', category: 'images', preset: { mode: 'ico', name: '' },
    paramDescriptions: { sizes: 'Sizes inside the .ico, 1-256, comma-separated (default 16,32,48).', background: 'Fill behind the artwork as hex, rgb() or hsl(), or "transparent".' },
    description: 'Convert an image to a single .ico file holding one PNG-compressed image per requested size (16, 32 and 48 px by default, up to 256); returns the .ico.',
    keywords: ['ico', 'icon', 'favicon.ico', 'windows icon', 'convert'] }),
  defineTool(iconSet, { id: 'app-icon-generator', name: 'App Icon Generator', category: 'images', preset: { mode: 'app', name: '' },
    paramDescriptions: { sizes: 'Square PNG sizes in pixels, comma-separated, 1-2048 (default 48,72,96,120,144,152,167,180,192,512,1024).', background: 'Fill behind the artwork as hex, rgb() or hsl(), or "transparent". With transparent, the iOS and App Store sizes (120, 152, 167, 180, 1024) are still put on white if the artwork has clear areas, since those icons must be opaque.' },
    description: 'Resize one square image into a set of PNG icons, by default 48, 72, 96, 144 and 192 (Android launcher densities), 120, 152, 167 and 180 (iOS home screen), 512 and 1024 (store listings); sizes can be overridden. iOS and App Store sizes are made opaque. Returns one PNG per size.',
    keywords: ['app icon', 'ios', 'android', 'launcher icon', 'pwa', 'resize'] }),
  defineTool(gifMaker, { id: 'gif-maker', name: 'GIF Maker', category: 'images',
    description: 'Turn a set of pictures into an animated GIF, with the speed and looping you choose; returns the .gif. Each frame gets its own palette of up to 256 colours (median cut, no dithering), and each frame replaces the last.',
    keywords: ['gif', 'animation', 'animated', 'frames', 'slideshow'] }),

  // Rule-based background removal.
  defineTool(removeBackground, { id: 'remove-background', name: 'Remove Flat Background', category: 'images',
    description: 'Make a flat, single-colour background transparent: starting from the image border, removes connected pixels within a tolerance of the background colour (auto-detected from the corners or given). It keys on colour only and does not recognise subjects, so it is not for photos with busy backgrounds. Returns a PNG.',
    keywords: ['transparent', 'background remover', 'flood fill', 'cutout', 'solid color', 'png'] }),
  defineTool(removeEverywhere, { id: 'remove-white-background', name: 'Remove White Background', category: 'images', preset: { color: '#ffffff' },
    description: 'Make the white background of an image transparent, for example for a logo or product photo; returns a PNG. By default only white that reaches the edge of the picture is removed, so white inside the subject is kept.',
    keywords: ['transparent', 'white background', 'logo', 'cutout', 'png'] }),
  defineTool(inkExtract, { id: 'signature-extractor', name: 'Signature Extractor', category: 'images',
    description: 'Lift dark handwriting off light paper: pixels darker than a brightness threshold are kept (optionally recoloured), brighter ones become transparent with a soft fade, and the result is trimmed to the ink. It keys on brightness only. Returns a PNG.',
    keywords: ['signature', 'handwriting', 'transparent', 'scan', 'ink', 'sign'] }),
  defineTool(chromaKey, { id: 'green-screen-remover', name: 'Green Screen Remover', category: 'images',
    description: 'Chroma-key a green (or blue) screen: a pixel is cleared when its green exceeds the larger of red and blue by more than a threshold, with a soft fade and optional spill removal. Returns a PNG.',
    keywords: ['chroma key', 'green screen', 'blue screen', 'transparent', 'keying'] }),

  defineTool(qrScan, { id: 'qr-scanner', name: 'QR Code Reader', category: 'utilities',
    description: 'See what a QR code says: open a screenshot, scan or saved image of the code and get its text or link. The code can be turned a little or by 90-degree steps; photos taken at an angle may not read, since perspective is not corrected.',
    keywords: ['qr', 'scan', 'decode', 'read qr', 'barcode'] }),

  // Social sizes. Platform recommendations change; each description states the size used.
  defineTool(socialImage, { id: 'social-image-resizer', name: 'Social Image Resizer', category: 'social',
    description: `Fit an image to a social platform canvas chosen by name (${Object.entries(SOCIAL_SIZES).map(([key, [w, h]]) => `${key} ${w}x${h}`).join(', ')}) or to a custom width and height, by cropping, padding or stretching; returns the image file.`,
    keywords: ['social media', 'resize', 'crop', 'instagram', 'linkedin', 'youtube', 'open graph'] }),
  social('instagram-post-image', 'Instagram Post Image', 'instagram-post', 'a square Instagram feed post', ['instagram', 'square', 'feed', '1080']),
  social('instagram-story-image', 'Instagram Story Image', 'instagram-story', 'a 9:16 Instagram story or reel cover', ['instagram', 'story', 'reel', 'vertical', '9:16']),
  social('linkedin-banner-image', 'LinkedIn Banner Image', 'linkedin-banner', 'a LinkedIn profile background banner', ['linkedin', 'cover', 'header', 'background']),
  social('linkedin-post-image', 'LinkedIn Post Image', 'linkedin-post', 'a LinkedIn link or post image', ['linkedin', 'share image', 'feed']),
  social('og-image-maker', 'Open Graph Image', 'og-image', 'the usual Open Graph link-preview size', ['og:image', 'open graph', 'link preview', 'meta', 'share card']),
  social('profile-picture-maker', 'Profile Picture Maker', 'profile', 'a square avatar (set shape to circle for a round one with transparent corners)', ['avatar', 'pfp', 'profile photo', 'circle', 'square']),
  social('x-header-image', 'X / Twitter Header Image', 'x-header', 'a 3:1 X (Twitter) profile header', ['twitter', 'x', 'header', 'banner', 'cover']),
  social('x-post-image', 'X / Twitter Post Image', 'x-post', 'a 16:9 X (Twitter) post image', ['twitter', 'x', 'tweet', 'post', '16:9']),
  social('youtube-banner-image', 'YouTube Banner Image', 'youtube-banner', 'YouTube channel art (keep key content in the central 1546x423 area, which is all that phones show; saved as JPEG by default, since YouTube takes banners up to 6 MB)', ['youtube', 'channel art', 'banner', 'cover']),
  social('youtube-thumbnail-image', 'YouTube Thumbnail Image', 'youtube-thumbnail', 'the size YouTube Help now recommends for a 16:9 video thumbnail (up to 50 MB; set 1280x720 for the long-standing smaller size)', ['youtube', 'thumbnail', 'video cover', '16:9']),
];
