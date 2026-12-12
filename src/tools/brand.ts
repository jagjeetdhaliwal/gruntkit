import { defineTool, type Tool } from '../registry.ts';
import { accessiblePairs, colorMix, colorName, colorScale, cssColorNames } from '../engines/design/colorkit.ts';
import { fontTester, sfntToWoff2Engine, textToSvg, woffToSfnt } from '../engines/design/glyphs.ts';
import { fontSubset } from '../engines/design/subset.ts';
import { otfToTtf } from '../engines/design/otf-to-ttf.ts';
import { iconSearch } from '../engines/design/icons.ts';
import { merchMockup } from '../engines/design/mockup.ts';
import { businessCards, certificate, flyer } from '../engines/design/print.ts';
import { ariaRoles, screenSizes } from '../engines/design/reference.ts';
import { monogram, shapeDivider, squircle, svgWave } from '../engines/design/shapes.ts';

export const brandTools: Tool[] = [
  // Colour
  defineTool(colorName, { id: 'color-name-finder', name: 'Name That Colour', category: 'design',
    description: 'Find the CSS named colour nearest to any hex, rgb() or hsl() colour, measured as distance in OKLab, with the next closest names and how far each is.',
    keywords: ['color name', 'what colour is this', 'hex to name', 'closest color name', 'name that color'] }),
  defineTool(cssColorNames, { id: 'css-color-names', name: 'CSS Named Colours', category: 'design',
    description: 'All 148 colour keywords of CSS Color Level 4 with their hex and rgb() values, searchable by name or hex and sortable by name, hue or lightness.',
    keywords: ['css colors', 'html color names', 'named colors list', 'color keywords', 'web colors'] }),
  defineTool(colorMix, { id: 'color-mixer', name: 'Colour Mixer', category: 'design',
    description: 'Blend two colours in any proportion, in OKLab, sRGB or linear light, and get the hex value, the matching CSS color-mix() and an optional row of steps.',
    keywords: ['mix colors', 'blend two colors', 'color-mix', 'colour blender', 'midpoint color'] }),
  defineTool(colorScale, { id: 'tailwind-palette', name: '50–950 Colour Scale', category: 'design',
    description: 'Make an eleven-step 50 to 950 scale from one brand colour, in OKLCH with your colour kept exactly at its step, as a list, CSS variables or a Tailwind @theme block.',
    keywords: ['tailwind color palette', 'color shades generator', '50-950', 'brand color scale', 'tints and shades', 'design tokens'] }),
  defineTool(accessiblePairs, { id: 'accessible-palette', name: 'Accessible Colour Pairs', category: 'design',
    description: 'From your palette, list every text-and-background pair that meets WCAG 2 contrast at AA, AA large or AAA, best first, with black and white text tried too.',
    keywords: ['accessible colors', 'wcag palette', 'color contrast pairs', 'a11y palette', 'aa contrast'] }),

  // SVG shapes
  defineTool(svgWave, { id: 'svg-wave-generator', name: 'SVG Wave Generator', category: 'design',
    description: 'Draw smooth SVG waves for section edges and backgrounds: crests, height, layers and colour, regular or uneven from a seed, filled above or below.',
    keywords: ['svg wave', 'wave divider', 'wavy background', 'wave shape', 'layered waves'] }),
  defineTool(shapeDivider, { id: 'svg-shape-divider', name: 'Section Shape Divider', category: 'design',
    description: 'Make a curved, tilted, triangle, arrow, zigzag, scalloped or book-fold edge between page sections, as inline SVG with the CSS to pin it to the top or bottom.',
    keywords: ['shape divider', 'section divider', 'curved edge', 'svg separator', 'angled section'] }),
  defineTool(squircle, { id: 'squircle-generator', name: 'Squircle Generator', category: 'design',
    description: 'Draw a squircle (superellipse) like a phone app icon as an SVG path, with the exponent you choose, plus a CSS clip-path of the same shape.',
    keywords: ['squircle', 'superellipse', 'app icon shape', 'rounded square', 'ios icon mask'] }),

  // Logos, icons and type
  defineTool(iconSearch, { id: 'icon-finder', name: 'Free Icon Finder', category: 'design',
    description: 'Search about 2,500 open-source Lucide icons (ISC licence, lucide.dev) by name or meaning and copy each as SVG in your size, colour and stroke width.',
    keywords: ['free icons', 'svg icons', 'icon search', 'lucide', 'line icons', 'ui icons'] }),
  defineTool(monogram, { id: 'monogram-maker', name: 'Monogram Maker', category: 'design',
    description: 'Make a monogram or initials logo as SVG: one to three letters in a circle, square, diamond or hexagon, in a classic first-LAST-middle order if you like.',
    keywords: ['monogram', 'initials logo', 'letter logo', 'wedding monogram', 'text logo'] }),
  defineTool(textToSvg, { id: 'text-to-svg', name: 'Text to SVG Paths', category: 'design',
    description: 'Turn text into SVG outlines with your own TrueType font (TTF, WOFF or WOFF2), so it looks the same everywhere and can go to a cutting machine or laser, with no font needed.',
    keywords: ['text to path', 'font to svg', 'outline text', 'cricut text', 'laser cut text', 'convert text to vector'] }),
  defineTool(fontTester, { id: 'font-tester', name: 'Font Tester', category: 'design',
    description: 'Preview a font file in a waterfall of sizes with your own sample text, and check which accents, symbols, Greek and Cyrillic letters it covers.',
    keywords: ['font preview', 'test a font', 'font waterfall', 'character coverage', 'type specimen'] }),
  defineTool(woffToSfnt, { id: 'woff-to-ttf', name: 'WOFF and WOFF2 to TTF', category: 'design',
    description: 'Unpack a WOFF or WOFF2 web font back into the TTF or OTF it holds, table for table, in your browser. Convert only fonts your licence lets you.',
    keywords: ['woff to ttf', 'woff2 to ttf', 'woff to otf', 'woff2 to otf', 'web font converter', 'unpack woff', 'font converter'] }),
  defineTool(sfntToWoff2Engine, { id: 'ttf-to-woff2', name: 'TTF to WOFF2', category: 'design',
    description: 'Pack a TTF or OTF font (or a WOFF) as WOFF2, the Brotli-compressed web font format every current browser loads, with Google\'s reference encoder.',
    keywords: ['ttf to woff2', 'otf to woff2', 'woff to woff2', 'compress font', 'web font', 'font converter', 'self-host fonts'] }),
  defineTool(otfToTtf, { id: 'otf-to-ttf', name: 'OTF to TTF Converter', category: 'design',
    description: 'Turn an OpenType font with CFF outlines (.otf) into a TrueType .ttf, its curves redrawn as quadratics by fontTools, for apps and devices that need TTF.',
    keywords: ['otf to ttf', 'cff to truetype', 'convert otf', 'opentype to truetype', 'font converter', 'postscript font to ttf', 'cu2qu'] }),
  defineTool(fontSubset, { id: 'font-subsetter', name: 'Font Subsetter', category: 'design',
    description: 'Cut a font down to the characters you use, from text or Unicode ranges, with HarfBuzz; save it as WOFF2, TTF or OTF for a much smaller web font.',
    keywords: ['subset font', 'font subsetting', 'reduce font size', 'pyftsubset', 'hb-subset', 'unicode-range', 'glyphhanger', 'web font optimisation'] }),

  // Screens
  defineTool(screenSizes, { id: 'screen-size-reference', name: 'Device Screen Sizes', category: 'design',
    description: 'Viewport sizes of popular phones, tablets and screens in CSS pixels, with pixel ratio, real resolution and the Tailwind, Bootstrap or Material breakpoint each falls in.',
    keywords: ['viewport sizes', 'device sizes', 'iphone screen size', 'breakpoints', 'responsive sizes', 'screen resolution list'] }),

  // Print and mockups
  defineTool(certificate, { id: 'certificate-maker', name: 'Certificate Maker', category: 'design',
    description: 'Make printable certificates of completion or thanks as a PDF, one page per name, with a heading, reason, date and signature lines, in a classic or modern style.',
    keywords: ['certificate template', 'certificate of completion', 'award certificate', 'printable certificate', 'certificate generator'] }),
  defineTool(flyer, { id: 'flyer-maker', name: 'Flyer Maker', category: 'design',
    description: 'Lay out an event flyer or poster as a print-ready PDF: a big headline, date, place, details and a call to action, in bold, classic or minimal style.',
    keywords: ['flyer maker', 'poster maker', 'event flyer', 'printable poster', 'flyer template'] }),
  defineTool(merchMockup, { id: 't-shirt-mockup', name: 'T-Shirt Mockup', category: 'design',
    description: 'Put your design or slogan on a flat T-shirt, hoodie or tote bag drawing in any garment colour, and get the mockup as SVG. The drawings are simple generic outlines.',
    keywords: ['t-shirt mockup', 'shirt design preview', 'merch mockup', 'hoodie mockup', 'tote bag mockup'] }),

  defineTool(businessCards, { id: 'business-card-maker', name: 'Business Card Maker', category: 'business',
    description: 'Make print-ready business cards as a PDF: ten to a sheet of A4 or Letter with crop marks, in 85 x 55 mm or 3.5 x 2 in, with an optional back side.',
    keywords: ['business card', 'visiting card', 'print business cards', 'business card template', 'card maker'] }),
  defineTool(ariaRoles, { id: 'aria-reference', name: 'ARIA Roles Reference', category: 'developer',
    description: 'Look up WAI-ARIA 1.2 roles: what each is for, the native HTML element to prefer, required states and where it must sit, by role, element or word.',
    keywords: ['aria roles', 'wai-aria', 'role attribute', 'accessibility roles', 'landmark roles', 'a11y'] }),
];
