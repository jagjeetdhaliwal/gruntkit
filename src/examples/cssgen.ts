import { strToU8, zipSync } from 'fflate';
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

// SCSS and Less output is that of the pinned compilers (Dart Sass 1.109.0, Less 4.9.1); the
// arithmetic and colours were checked by hand.
const SCSS_CARD = "@use \"sass:math\";\n\n$gap: 24px;\n$brand: #0a66c2;\n\n@mixin stack($space) {\n  display: flex;\n  flex-direction: column;\n  gap: $space;\n}\n\n.card {\n  @include stack(math.div($gap, 2));\n  border: 1px solid $brand;\n  &:hover { border-color: black; }\n  .title { font-size: 1.25rem; }\n}\n";
// Small projects for the importers: loose files, and a .zip of a folder (whose top folder is
// dropped, and whose README is ignored).
const at1980 = { mtime: new Date(1980, 0, 1) };
const SCSS_PROJECT: Record<string, string> = {
  'site/main.scss': '@use "base/reset";\n@use "abstracts" as theme;\n@use "components/button";\n\nbody {\n  color: theme.$ink;\n  margin: theme.space(3);\n}\n',
  'site/abstracts/_index.scss': '@forward "colors";\n@forward "spacing";\n',
  'site/abstracts/_colors.scss': '$brand: #0a66c2 !default;\n$ink: #1b1f24;\n',
  'site/abstracts/_spacing.scss': '$unit: 8px;\n\n@function space($n) {\n  @return $unit * $n;\n}\n',
  'site/components/_button.scss': '@use "../abstracts" as a;\n\n.button {\n  padding: a.space(1) a.space(2);\n  background: a.$brand;\n}\n',
  'site/base/_reset.sass': '*\n  box-sizing: border-box\n',
  'site/README.md': '# Site styles\n',
};
const LESS_PROJECT: Record<string, string> = {
  'styles/main.less': '@import "theme/mixins";\n@import "print.css";\n\n.button {\n  .rounded();\n  color: @brand;\n}\n',
  'styles/theme/mixins.less': '@import "variables";\n\n.rounded(@r: @radius) {\n  border-radius: @r;\n}\n',
  'styles/theme/variables.less': '@brand: #0a66c2;\n@radius: 4px;\n',
};
const zipOf = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([path, body]) => [path, strToU8(body)])), at1980);
addFixture('scss-project-zip', async () => ({ name: 'site.zip', type: 'application/zip', bytes: zipOf(SCSS_PROJECT) }));
addFixture('less-project-zip', async () => ({ name: 'styles.zip', type: 'application/zip', bytes: zipOf(LESS_PROJECT) }));
addFixture('scss-colors', async () => ({ name: '_colors.scss', type: 'text/x-scss', bytes: bytes('$brand: #0a66c2;\n$ink: #1b1f24;\n') }));
addFixture('scss-card', async () => ({ name: 'card.scss', type: 'text/x-scss', bytes: bytes('@use "colors" as c;\n\n.card {\n  color: c.$ink;\n  border: 1px solid c.$brand;\n}\n') }));
addFixture('less-variables', async () => ({ name: 'variables.less', type: 'text/x-less', bytes: bytes('@brand: #0a66c2;\n@radius: 4px;\n') }));
addFixture('less-mixins', async () => ({ name: 'mixins.less', type: 'text/x-less', bytes: bytes('@import "variables";\n\n.rounded(@r: @radius) {\n  border-radius: @r;\n}\n') }));
addFixture('less-card', async () => ({ name: 'card.less', type: 'text/x-less', bytes: bytes('@import "mixins";\n\n.card {\n  .rounded(8px);\n  border: 1px solid @brand;\n}\n') }));

const LESS_BUTTON ="@brand: #0a66c2;\n@radius: 6px;\n\n.rounded(@r: @radius) {\n  border-radius: @r;\n}\n\n.button {\n  color: @brand;\n  .rounded();\n  padding: (@radius * 2) @radius;\n  &:hover { color: darken(@brand, 10%); }\n}\n";

export const cssgenExamples: Examples = {
  'scss-to-css': [
    { title: 'variables, a mixin, nesting and sass:math', args: { input: SCSS_CARD }, expect: { text: ".card {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n  border: 1px solid #0a66c2;\n}\n.card:hover {\n  border-color: black;\n}\n.card .title {\n  font-size: 1.25rem;\n}", data: { warnings: [] } }, source: 'worked out by hand: math.div(24px, 2) = 12px, & joins the parent selector; matches Dart Sass 1.109.0' },
    { title: 'the same, compressed', args: { input: SCSS_CARD, style: 'compressed' }, expect: { text: ".card{display:flex;flex-direction:column;gap:12px;border:1px solid #0a66c2}.card:hover{border-color:#000}.card .title{font-size:1.25rem}" }, source: 'Dart Sass 1.109.0; compressed output writes black as #000' },
    { title: 'the indented syntax, with a map and @each', args: { input: "$sizes: (sm: 4px, md: 8px)\n\n@each $name, $size in $sizes\n  .pad-#{$name}\n    padding: $size\n", syntax: 'sass' }, expect: { text: ".pad-sm {\n  padding: 4px;\n}\n\n.pad-md {\n  padding: 8px;\n}" } },
    { title: 'deprecated functions still compile, with the warnings after the CSS', args: { input: "@use \"sass:color\";\n.link {\n  color: color.adjust(#0a66c2, $lightness: -10%);\n  background: lighten(#eee, 5%);\n}" }, expect: { contains: [".link {\n  color: rgb(2.9411764706%, 30%, 57.0588235294%);\n  background: rgb(98.3333333333%, 98.3333333333%, 98.3333333333%);\n}\n\n/* Sass warnings:", 'deprecated: line 4: lighten() is deprecated. Suggestions: color.scale($color, $lightness: 75%) or color.adjust($color, $lightness: 5%)'] }, source: 'HSL of #0a66c2 is 210deg, 90.2%, 40%; 30% lightness gives rgb(2.94%, 30%, 57.06%) (Python colorsys); #eee at 98.33% lightness' },
    {
      title: 'a project as a .zip: partials, @use ... as, @forward, an index file and a .sass file',
      args: { files: [{ fixture: 'scss-project-zip' }] },
      expect: {
        text: '* {\n  box-sizing: border-box;\n}\n\n.button {\n  padding: 8px 16px;\n  background: #0a66c2;\n}\n\nbody {\n  color: #1b1f24;\n  margin: 24px;\n}',
        data: { entry: 'main.scss', loaded: ['base/_reset.sass', 'abstracts/_index.scss', 'abstracts/_colors.scss', 'abstracts/_spacing.scss', 'components/_button.scss'] },
      },
      source: 'worked out by hand: "abstracts" finds abstracts/_index.scss, which forwards $brand, $ink and space(); space(1) = 8px, space(2) = 16px, space(3) = 24px; each module\'s CSS comes once, in the order first used',
    },
    { title: 'loose files: the one that is not a partial is compiled', args: { files: [{ fixture: 'scss-colors' }, { fixture: 'scss-card' }] }, expect: { text: '.card {\n  color: #1b1f24;\n  border: 1px solid #0a66c2;\n}', data: { entry: 'card.scss', loaded: ['_colors.scss'] } } },
    { title: 'pasted text that uses a file given', args: { input: '@use "colors";\n\na {\n  color: colors.$brand;\n}', files: [{ fixture: 'scss-colors' }] }, expect: { text: 'a {\n  color: #0a66c2;\n}', data: { entry: null } } },
    { title: 'a chosen entry inside the .zip', args: { files: [{ fixture: 'scss-project-zip' }], entry: 'components/_button' }, expect: { text: '.button {\n  padding: 8px 16px;\n  background: #0a66c2;\n}', data: { entry: 'components/_button.scss' } } },
    { title: 'an import that is not among the files', args: { input: "@use \"variables\";\n.a { color: variables.$brand; }" }, expect: { error: 'Sass error on line 1, column 1: Can\'t find "variables" among the files given: looked in the top folder for variables or _variables' } },
    { title: 'a path cannot climb out of the project', args: { input: '@use "../../secrets";', files: [{ fixture: 'scss-project-zip' }] }, expect: { error: 'climbs out of the project\'s top folder' } },
    { title: 'a syntax error gives its line and column', args: { input: ".a {\n  color: ;\n}" }, expect: { error: 'Sass error on line 2, column 10: Expected expression.' } },
  ],
  'less-to-css': [
    { title: 'variables, a mixin with a default, operations and darken()', args: { input: LESS_BUTTON }, expect: { text: ".button {\n  color: #0a66c2;\n  border-radius: 6px;\n  padding: 12px 6px;\n}\n.button:hover {\n  color: #084c91;\n}" }, source: 'darken(#0a66c2, 10%): HSL lightness 40% to 30% gives #084c91 (Python colorsys); 6px x 2 = 12px' },
    { title: 'the same, compressed', args: { input: LESS_BUTTON, style: 'compressed' }, expect: { text: ".button{color:#0a66c2;border-radius:6px;padding:12px 6px}.button:hover{color:#084c91}" } },
    { title: 'guarded mixins pick a text colour for the background', args: { input: ".text(@bg) when (lightness(@bg) >= 50%) { color: black; }\n.text(@bg) when (lightness(@bg) < 50%) { color: white; }\n.light { .text(#f5f5f5); }\n.dark { .text(#222); }" }, expect: { text: ".light {\n  color: black;\n}\n.dark {\n  color: white;\n}" } },
    {
      title: 'a project as a .zip: @import with paths relative to each file; a .css import is kept',
      args: { files: [{ fixture: 'less-project-zip' }] },
      expect: { text: '@import "print.css";\n.button {\n  border-radius: 4px;\n  color: #0a66c2;\n}', data: { entry: 'main.less', loaded: ['theme/mixins.less', 'theme/variables.less'] } },
      source: 'worked out by hand: "variables" in theme/mixins.less is theme/variables.less; .rounded() takes the default @radius of 4px; a .css import stays a CSS @import',
    },
    { title: 'loose files: the one no other file imports is compiled', args: { files: [{ fixture: 'less-variables' }, { fixture: 'less-mixins' }, { fixture: 'less-card' }] }, expect: { text: '.card {\n  border-radius: 8px;\n  border: 1px solid #0a66c2;\n}', data: { entry: 'card.less', loaded: ['mixins.less', 'variables.less'] } } },
    { title: 'pasted text that imports a file given', args: { input: '@import "variables";\n\n.link {\n  color: @brand;\n}', files: [{ fixture: 'less-variables' }] }, expect: { text: '.link {\n  color: #0a66c2;\n}', data: { entry: null } } },
    { title: 'an import that is not among the files', args: { input: "@import \"theme.less\";\n.a { color: @brand; }" }, expect: { error: 'Less error on line 1, column 1: Can\'t find "theme.less" among the files given: looked in the top folder for theme.less' } },
    { title: 'a path cannot climb out of the project', args: { input: '@import "../../secrets";', files: [{ fixture: 'less-project-zip' }] }, expect: { error: '"../../secrets" climbs out of the project\'s top folder' } },
    { title: 'an undefined variable', args: { input: ".a {\n  color: @brand;\n}" }, expect: { error: 'Less error on line 2, column 10: variable @brand is undefined' } },
    { title: 'inline JavaScript is never run', args: { input: ".a { width: `1 + 1`; }" }, expect: { error: 'inline JavaScript (`...` in backticks) is not supported, as it would run code' } },
  ],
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
    { title: 'a WOFF2 and a TTF of the same face share one rule, WOFF2 first', args: { inputs: [{ fixture: 'brand-font' }, { fixture: 'brand-font-woff2' }] }, expect: { contains: ['src: url("/fonts/Tiny.woff2") format("woff2"),\n       url("/fonts/Tiny.ttf") format("truetype");', '<link rel="preload" href="/fonts/Tiny.woff2" as="font" type="font/woff2" crossorigin>'], data: { faces: [{ family: 'Tiny', weight: '400', style: 'normal', files: ['Tiny.woff2', 'Tiny.ttf'] }] } } },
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
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'The input is not valid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
};
