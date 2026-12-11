import { addFixture } from './fixtures.ts';
import type { Examples } from './types.ts';

// Expected CSS was worked out by hand from the CSS specifications (Grid, Flexbox,
// Masking, Filter Effects, Selectors Level 4 for specificity). Easing values were
// checked with an independent Python bisection of the cubic Bezier. The tint
// filter search is seeded, so its output is repeatable; the colour it reports is
// computed with the Filter Effects matrices.

const bytes = (text: string) => new TextEncoder().encode(text);
addFixture('cssgen-icon-star', async () => ({ name: 'Star.svg', type: 'image/svg+xml', bytes: bytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>Star</title><path fill="#f5b301" d="M12 2l3 7h7l-5.5 4 2 7L12 16l-6.5 4 2-7L2 9h7z"/></svg>') }));
addFixture('cssgen-icon-ring', async () => ({ name: 'ring icon.svg', type: 'image/svg+xml', bytes: bytes('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient></defs><circle cx="8" cy="8" r="6" stroke="url(#g)" fill="none"/></svg>') }));

export const cssgenExamples: Examples = {
  'css-grid-generator': [
    {
      title: 'named areas',
      args: { columns: '200px 1fr', areas: 'header header\nsidebar main\nfooter footer' },
      expect: {
        contains: ['.grid {\n  display: grid;\n  grid-template-columns: 200px 1fr;\n  grid-template-areas: "header header"\n    "sidebar main"\n    "footer footer";\n  gap: 16px;\n}', '.grid__sidebar { grid-area: sidebar; }', '<div class="grid__main">main</div>'],
      },
    },
    {
      title: 'equal columns with separate row and column gaps',
      args: { columns: '3', items: 3, gap: '8px 16px' },
      expect: { text: '.grid {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 8px 16px;\n}\n\n<div class="grid">\n  <div>1</div>\n  <div>2</div>\n  <div>3</div>\n</div>' },
    },
    { title: 'an area that is not a rectangle', args: { areas: 'a b\nb b' }, expect: { error: 'Area "b" is not a rectangle' } },
  ],
  'flexbox-generator': [
    {
      args: { justifyContent: 'space-between', alignItems: 'center', wrap: 'wrap', items: 2 },
      expect: { text: '.flex {\n  display: flex;\n  flex-wrap: wrap;\n  justify-content: space-between;\n  align-items: center;\n  gap: 12px;\n}\n\n<div class="flex">\n  <div>1</div>\n  <div>2</div>\n</div>' },
    },
    { title: 'a column of equal items', args: { direction: 'column', grow: true, items: 1, gap: '0' }, expect: { contains: ['flex-direction: column;', '.flex > * { flex: 1; }'] } },
  ],
  'clip-path-generator': [
    { args: { shape: 'hexagon' }, expect: { contains: ['clip-path: polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%);'] } },
    {
      title: 'a regular pentagon',
      args: { shape: 'regular-polygon', sides: 5 },
      expect: { data: { value: 'polygon(50% 0%, 97.55% 34.55%, 79.39% 90.45%, 20.61% 90.45%, 2.45% 34.55%)' } },
      source: 'cos and sin of -90°, -18°, 54°, 126° and 198°, by hand',
    },
    { title: 'custom points', args: { shape: 'custom', points: '0 0, 100% 0, 50 100' }, expect: { data: { value: 'polygon(0% 0%, 100% 0%, 50% 100%)' } } },
    { title: 'too few points', args: { shape: 'custom', points: '0 0, 1 1' }, expect: { error: 'at least 3 points' } },
  ],
  'css-animation-generator': [
    {
      args: { animation: 'fade-in', duration: 250, delay: 100, timing: 'ease-out', name: 'appear' },
      expect: { text: '@keyframes appear {\n  from { opacity: 0; }\n  to { opacity: 1; }\n}\n\n.appear {\n  animation: appear 250ms ease-out 100ms both;\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .appear { animation: none; }\n}' },
    },
    { title: 'repeating', args: { animation: 'spin', duration: 1000, timing: 'linear', iterations: 'infinite', fillMode: 'none' }, expect: { data: { shorthand: 'spin 1s linear infinite' } } },
    { title: 'bad timing', args: { timing: 'fast' }, expect: { error: 'timing must be' } },
  ],
  'cubic-bezier-editor': [
    {
      args: { curve: 'ease', steps: 5 },
      expect: { contains: ['cubic-bezier(0.25, 0.1, 0.25, 1)\nsame as the keyword: ease', 'transition: transform 300ms ease;', ' 0.25  0.4085\n 0.50  0.8024\n 0.75  0.9605'] },
      source: 'Python bisection of the curve',
    },
    {
      title: 'an overshooting curve',
      args: { curve: 'cubic-bezier(0.34, 1.56, 0.64, 1)', steps: 3 },
      expect: { data: { overshoot: true, keyword: null, samples: [{ time: 0, progress: 0 }, { time: 0.5, progress: 1.0874 }, { time: 1, progress: 1 }] } },
      source: 'Python bisection of the curve',
    },
    { title: 'x outside 0 to 1', args: { curve: '1.2, 0, 0.5, 1' }, expect: { error: 'x1 and x2 must be between 0 and 1' } },
  ],
  'css-loader-generator': [
    {
      args: { style: 'ring', size: 32, color: '#000', speed: 800 },
      expect: { contains: ['<div class="loader" role="status"><span class="loader__label">Loading…</span></div>', '  border: 4px solid rgba(0, 0, 0, 0.2);\n  border-top-color: #000000;', 'animation: loader-spin 0.8s linear infinite;', 'animation-duration: 2.4s;'] },
    },
    { title: 'bouncing dots', args: { style: 'dots', size: 40 }, expect: { contains: ['width: 10px;', 'animation-delay: -0.32s;'] } },
  ],
  'css-gradient-text': [
    {
      args: { colors: '#f00, #00f', angle: 45 },
      expect: { contains: ['.gradient-text {\n  color: #ff0000;\n  background-image: linear-gradient(45deg, #ff0000, #0000ff);\n  -webkit-background-clip: text;\n  background-clip: text;\n  -webkit-text-fill-color: transparent;\n}', '<h1 class="gradient-text">Gradient text</h1>'] },
    },
    { title: 'moving', args: { colors: 'rgb(255 0 0) #0f0', animate: true }, expect: { contains: ['linear-gradient(90deg, #ff0000, #00ff00, #ff0000)', 'background-size: 200% auto;', '@keyframes gradient-text-shift'] } },
    { title: 'one colour', args: { colors: '#fff' }, expect: { error: 'at least two colours' } },
  ],
  'css-filter-generator': [
    { args: { brightness: 120, sepia: 30, blur: 2 }, expect: { text: 'filter: blur(2px) brightness(120%) sepia(30%);' } },
    {
      title: 'recolour a black icon',
      args: { mode: 'tint', target: '#16a34a' },
      expect: { matches: '^filter: brightness\\(0\\) saturate\\(100%\\) invert\\(\\d+%\\) sepia\\(\\d+%\\) saturate\\(\\d+%\\) hue-rotate\\(\\d+deg\\) brightness\\(\\d+%\\) contrast\\(\\d+%\\);', contains: ['for target #16a34a (near exact'] },
    },
    { title: 'out of range', args: { opacity: 150 }, expect: { error: 'opacity must be from 0 to 100' } },
  ],
  'css-scrollbar-generator': [
    {
      args: { scope: '.panel', thumb: '#94a3b8', track: '#f1f5f9' },
      expect: { contains: ['.panel {\n  scrollbar-width: auto;\n  scrollbar-color: #94a3b8 #f1f5f9;\n}', '.panel::-webkit-scrollbar { width: 10px; height: 10px; }', '.panel::-webkit-scrollbar-thumb:hover { background: #768293; }'] },
    },
    { title: 'thin, for the whole page', args: { width: 6 }, expect: { contains: ['html {\n  scrollbar-width: thin;', '  ::-webkit-scrollbar { width: 6px; height: 6px; }'] } },
  ],
  'css-toggle-generator': [
    {
      args: { width: 40 },
      expect: { contains: ['<input type="checkbox" role="switch">', '  width: 40px;\n  height: 22px;\n  border-radius: 22px;', '  top: 2px;\n  left: 2px;\n  width: 18px;\n  height: 18px;', 'transform: translateX(18px);', 'input:focus-visible + .switch__track'] },
    },
    { title: 'too small', args: { width: 10 }, expect: { error: 'width must be from 28 to 120' } },
  ],
  'css-triangle': [
    { args: { direction: 'right', width: 40, height: 30 }, expect: { text: '.triangle {\n  width: 0;\n  height: 0;\n  border-top: 15px solid transparent;\n  border-bottom: 15px solid transparent;\n  border-left: 40px solid #4f46e5;\n}' } },
    { title: 'with clip-path', args: { direction: 'down-left', method: 'clip-path', color: '#000' }, expect: { contains: ['background: #000000;', 'clip-path: polygon(0 0, 100% 100%, 0 100%);'] } },
  ],
  'css-specificity': [
    {
      args: { input: '#nav .item > a:hover\nul li\n:where(#x) p\n:is(#a, .b) span::before\na:not(.x, #y)\nli:nth-child(2n of .important)\n.a.b.c, h1 + p' },
      expect: {
        contains: ['1,2,1  #nav .item > a:hover\n1,0,2  :is(#a, .b) span::before\n1,0,1  a:not(.x, #y)\n0,3,0  .a.b.c\n0,2,1  li:nth-child(2n of .important)\n0,0,2  ul li\n0,0,2  h1 + p\n0,0,1  :where(#x) p'],
      },
      source: 'Selectors Level 4, section 17, by hand',
    },
    { title: 'a whole rule', args: { input: 'input[type="email"]:focus { outline: none }', sort: false }, expect: { data: { selectors: [{ selector: 'input[type="email"]:focus', value: '0,2,1' }] } } },
    { title: 'unbalanced', args: { input: 'a:not(.x' }, expect: { error: 'Unbalanced' } },
  ],
  'svg-to-data-uri': [
    {
      args: { input: '<svg viewBox="0 0 10 10"><path d="M0 0h10v10z" fill="#f00"/></svg>', output: 'uri' },
      expect: { text: 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 10 10\'%3E%3Cpath d=\'M0 0h10v10z\' fill=\'%23f00\'/%3E%3C/svg%3E' },
    },
    { title: 'Base64', args: { input: '<svg xmlns="http://www.w3.org/2000/svg"/>', encoding: 'base64', output: 'css' }, expect: { text: 'background-image: url("data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=");' }, source: 'base64 of the input' },
    { title: 'not SVG', args: { input: '<div></div>' }, expect: { error: 'is not an SVG document' } },
  ],
  'svg-sprite-generator': [
    {
      args: { inputs: [{ fixture: 'cssgen-icon-star' }, { fixture: 'cssgen-icon-ring' }], removeColors: true },
      expect: {
        contains: ['2 symbols: icon-star, icon-ring-icon', '<svg class="icon" aria-hidden="true"><use href="#icon-star"></use></svg>'],
        data: { symbols: [{ id: 'icon-star', viewBox: '0 0 24 24' }, { id: 'icon-ring-icon', viewBox: '0 0 16 16' }] },
        files: { count: 1, type: 'image/svg+xml', contains: ['<symbol id="icon-star" viewBox="0 0 24 24"><title>Star</title>', 'fill="currentColor"', 'id="icon-ring-icon-g"', 'stroke="url(#icon-ring-icon-g)"'] },
      },
    },
  ],
  'svg-path-editor': [
    {
      title: 'to relative commands',
      args: { input: 'M10 10 h 20 v 20 h -20 Z m 40 0 l 10 10', to: 'relative' },
      expect: { contains: ['M10 10 h20 v20 h-20 z m40 0 l10 10\n\nbounding box: x 10, y 10, width 50, height 20'] },
    },
    {
      title: 'scale and move, with an arc',
      args: { input: '<path d="M10 10 C 20 0 30 0 40 10 A 10 10 0 0 1 40 30"/>', scale: '2', translate: '5,5' },
      expect: { data: { d: 'M25 25 C45 5 65 5 85 25 A20 20 0 0 1 85 65', bbox: { x: 25, y: 10, width: 80, height: 55 } } },
      source: 'by hand: the curve tops out at y = 10 (t = 0.5); the arc is a half circle reaching x = 105',
    },
    { title: 'fit to a 24 box', args: { input: 'M0 0 L 100 50', fit: 24 }, expect: { data: { d: 'M0 6 L24 18', viewBox: '0 6 24 12' } } },
    { title: 'no move first', args: { input: 'L 10 10' }, expect: { error: 'must start with a move command' } },
  ],
  'font-face-generator': [
    {
      args: { inputs: [{ fixture: 'files-font' }] },
      expect: {
        contains: ['@font-face {\n  font-family: "Example Sans";\n  src: url("/fonts/example.ttf") format("truetype");\n  font-weight: 700;\n  font-style: normal;\n  font-display: swap;\n}', '<link rel="preload" href="/fonts/example.ttf" as="font" type="font/ttf" crossorigin>'],
        data: { faces: [{ family: 'Example Sans', weight: '700', style: 'normal', files: ['example.ttf'] }] },
      },
    },
    { title: 'embedded', args: { inputs: [{ fixture: 'files-font' }], embed: true, family: 'Brand' }, expect: { matches: 'font-family: "Brand";\\n  src: url\\("data:font/ttf;base64,AAEAAA' } },
    { title: 'not a font', args: { inputs: [{ fixture: 'txt' }] }, expect: { error: 'is not a TTF, OTF, WOFF or WOFF2 font' } },
  ],
  'design-tokens-converter': [
    {
      title: 'W3C format to CSS custom properties',
      args: { input: '{"color":{"$type":"color","brand":{"$value":"#0055ff"},"text":{"$value":"{color.brand}","$description":"Body text"}},"space":{"sm":{"$type":"dimension","$value":{"value":4,"unit":"px"}}},"shadow":{"card":{"$type":"shadow","$value":{"offsetX":"0px","offsetY":"2px","blur":"4px","spread":"0px","color":"#0003"}}},"font":{"body":{"$type":"fontFamily","$value":["Inter","Helvetica Neue","sans-serif"]}},"ease":{"$type":"cubicBezier","$value":[0.4,0,0.2,1]}}' },
      expect: { text: ':root {\n  --color-brand: #0055ff;\n  --color-text: var(--color-brand); /* Body text */\n  --space-sm: 4px;\n  --shadow-card: 0px 2px 4px 0px #0003;\n  --font-body: Inter, "Helvetica Neue", sans-serif;\n  --ease: cubic-bezier(0.4, 0, 0.2, 1);\n}' },
    },
    {
      title: 'Tokens Studio to a Tailwind theme',
      args: { input: '{"color":{"brand":{"value":"#0055ff","type":"color"}},"radius":{"md":{"value":"6px"}}}', format: 'tailwind' },
      expect: { contains: ['"colors": {\n        "brand": "#0055ff"\n      },\n      "borderRadius": {\n        "md": "6px"\n      }'] },
    },
    { title: 'Sass with references kept', args: { input: '{"color":{"brand":{"$value":"#0055ff","$type":"color"},"link":{"$value":"{color.brand}"}}}', format: 'scss' }, expect: { text: '$color-brand: #0055ff;\n$color-link: $color-brand;' } },
    { title: 'a loop', args: { input: '{"a":{"$value":"{b}"},"b":{"$value":"{a}"}}' }, expect: { error: 'refers back to itself' } },
  ],
};
