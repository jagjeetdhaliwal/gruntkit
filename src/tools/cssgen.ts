import { defineTool, type Tool } from '../registry.ts';
import { designTokens, fontFace } from '../engines/cssgen/assets.ts';
import { clipPath, cssAnimation, cssFilter, cssLoader, cssScrollbar, cssSpecificity, cssToggle, cssTriangle, cubicBezier, gradientText } from '../engines/cssgen/effects.ts';
import { cssFlex, cssGrid } from '../engines/cssgen/layout.ts';
import { lessToCss, scssToCss } from '../engines/cssgen/preprocess.ts';
import { svgPathEdit, svgSprite, svgToDataUri } from '../engines/cssgen/svg.ts';

export const cssgenTools: Tool[] = [
  // Layout
  defineTool(cssGrid, { id: 'css-grid-generator', name: 'CSS Grid Generator', category: 'developer',
    description: 'Build a CSS grid: column and row tracks, gaps, alignment and named template areas, with the matching HTML and a preview of the layout.',
    keywords: ['css grid', 'grid layout', 'grid-template-areas', 'grid template columns', 'layout generator'] }),
  defineTool(cssFlex, { id: 'flexbox-generator', name: 'Flexbox Generator', category: 'developer',
    description: 'Set up a flex container (direction, wrapping, justify-content, align-items, gap) and get the CSS and HTML, with a preview of where the items land.',
    keywords: ['flexbox', 'display flex', 'justify-content', 'align-items', 'flex layout'] }),

  // Effects
  defineTool(clipPath, { id: 'clip-path-generator', name: 'CSS clip-path Generator', category: 'developer',
    description: 'Cut an element into a shape with clip-path: triangles, polygons, stars, arrows, chevrons, circles, a regular polygon of any sides, or your own points.',
    keywords: ['clip-path', 'css shapes', 'polygon', 'clip path maker', 'hexagon css'] }),
  defineTool(cssAnimation, { id: 'css-animation-generator', name: 'CSS Keyframe Animation Generator', category: 'developer',
    description: 'Write @keyframes and the animation rule for fades, slides, zooms, bounces, shakes and spins, with timing, repeats and a reduced-motion fallback.',
    keywords: ['css animation', 'keyframes', 'animate css', 'fade in', 'bounce animation', 'animation generator'] }),
  defineTool(cubicBezier, { id: 'cubic-bezier-editor', name: 'Cubic Bezier Easing Editor', category: 'developer',
    description: 'Check a cubic-bezier() easing curve or a named easing: see the curve, how far along it is at each moment, whether it overshoots, and the transition CSS.',
    keywords: ['cubic-bezier', 'easing', 'timing function', 'ease-in-out', 'transition curve', 'easings'] }),
  defineTool(cssLoader, { id: 'css-loader-generator', name: 'CSS Loading Spinner Generator', category: 'developer',
    description: 'Make a pure CSS loading spinner (ring, dots, bars, pulse) in your size, colour and speed, with a screen-reader label and slower motion for reduced-motion users.',
    keywords: ['css spinner', 'loader', 'loading animation', 'spinner generator', 'css loader'] }),
  defineTool(gradientText, { id: 'css-gradient-text', name: 'CSS Gradient Text Generator', category: 'developer',
    description: 'Fill text with a linear, radial or conic gradient using background-clip: text, with a plain colour fallback and an optional moving gradient.',
    keywords: ['gradient text', 'background-clip text', 'text gradient', 'rainbow text css'] }),
  defineTool(cssFilter, { id: 'css-filter-generator', name: 'CSS Filter Generator', category: 'developer',
    description: 'Combine CSS filters (blur, brightness, contrast, greyscale, hue, sepia...), or find the filter that recolours a black icon or SVG to any colour.',
    keywords: ['css filter', 'filter generator', 'color to filter', 'recolor svg', 'hue-rotate', 'icon colour filter'] }),
  defineTool(cssScrollbar, { id: 'css-scrollbar-generator', name: 'CSS Scrollbar Styler', category: 'developer',
    description: 'Style scrollbars with scrollbar-color and scrollbar-width, plus the ::-webkit-scrollbar rules Safari still needs: thickness, colours, hover and rounding.',
    keywords: ['custom scrollbar', 'scrollbar css', 'webkit-scrollbar', 'scrollbar-color', 'scrollbar style'] }),
  defineTool(cssToggle, { id: 'css-toggle-generator', name: 'CSS Toggle Switch Generator', category: 'developer',
    description: 'Make an accessible on/off switch from a checkbox with role="switch": your size and colours, a visible focus ring and no JavaScript.',
    keywords: ['toggle switch', 'css switch', 'checkbox toggle', 'switch button', 'ios toggle'] }),
  defineTool(cssTriangle, { id: 'css-triangle', name: 'CSS Triangle Generator', category: 'developer',
    description: 'Make a triangle pointing in any of eight directions in pure CSS, with the transparent-border trick or clip-path, for tooltips, arrows and carets.',
    keywords: ['css triangle', 'css arrow', 'tooltip arrow', 'caret', 'border triangle'] }),
  defineTool(cssSpecificity, { id: 'css-specificity', name: 'CSS Specificity Calculator', category: 'developer',
    description: 'Work out the specificity of CSS selectors, including :is(), :not(), :has() and :where(), and sort them to see which rule wins.',
    keywords: ['specificity', 'selector weight', 'css specificity calculator', 'which rule wins', 'cascade'] }),

  // SVG
  defineTool(svgToDataUri, { id: 'svg-to-data-uri', name: 'SVG to Data URI', category: 'developer',
    description: 'Turn SVG markup into a compact URL-encoded (or Base64) data URI for CSS backgrounds and <img> tags, with only the characters that need it escaped.',
    keywords: ['svg data uri', 'svg to css', 'inline svg', 'url encode svg', 'svg background'] }),
  defineTool(svgSprite, { id: 'svg-sprite-generator', name: 'SVG Sprite Generator', category: 'developer',
    description: 'Combine SVG icons into one sprite of <symbol> elements, with clashing ids renamed, optional currentColor fills, and the <use> code for each icon.',
    keywords: ['svg sprite', 'symbol sprite', 'icon sprite', 'svg use', 'svg icons'] }),
  defineTool(svgPathEdit, { id: 'svg-path-editor', name: 'SVG Path Editor', category: 'developer',
    description: 'Rewrite SVG path data: absolute or relative commands, move, scale, flip, fit to a box and round numbers, with its bounding box and a preview.',
    keywords: ['svg path', 'path d attribute', 'path data', 'relative to absolute', 'svg path scale', 'bounding box'] }),

  // Preprocessors
  defineTool(scssToCss, { id: 'scss-to-css', name: 'SCSS to CSS Compiler', category: 'developer',
    description: 'Compile SCSS or indented Sass to CSS with Dart Sass, expanded or compressed. One stylesheet at a time: built-in modules work, but @use or @import of other files do not.',
    keywords: ['scss to css', 'sass to css', 'sass compiler', 'compile scss', 'dart sass', 'scss compiler online', 'indented sass'] }),
  defineTool(lessToCss, { id: 'less-to-css', name: 'Less to CSS Compiler', category: 'developer',
    description: 'Compile Less to CSS with the official Less compiler: variables, mixins, guards and functions. One stylesheet at a time: @import of other .less files and @plugin are refused.',
    keywords: ['less to css', 'less compiler', 'compile less', 'lesscss', 'less online'] }),

  // Fonts and tokens
  defineTool(fontFace, { id: 'font-face-generator', name: '@font-face Generator', category: 'developer',
    description: 'Write @font-face rules from your font files: family, weight and style read from the fonts, the formats in the right order, preload tags, or fonts embedded.',
    keywords: ['font-face', '@font-face', 'web fonts', 'self-host fonts', 'woff2', 'font css'] }),
  defineTool(designTokens, { id: 'design-tokens-converter', name: 'Design Tokens Converter', category: 'developer',
    description: 'Turn design tokens JSON (W3C format or Tokens Studio) into CSS custom properties, Sass variables, a JS module or a Tailwind theme, with references resolved.',
    keywords: ['design tokens', 'tokens studio', 'style dictionary', 'css variables', 'tailwind theme', 'dtcg'] }),
];
